import { atomRelayOrigin, isAtomRelayKey } from "@t3tools/client-runtime/atom-relay";
import { AtomRelayConfig, type AtomRelayState, type AtomRelayUpdate } from "@t3tools/contracts/ipc";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { DesktopEnvironment } from "../app/DesktopEnvironment.ts";
import { DesktopManagedPolicy } from "../app/DesktopManagedPolicy.ts";
import { ElectronSafeStorage } from "../electron/ElectronSafeStorage.ts";
import { startAtomRelay } from "./atomRelayConnector.ts";

const configJson = Schema.fromJsonString(
  Schema.Struct({ ...AtomRelayConfig.fields, paused: Schema.optionalKey(Schema.Boolean) }),
);
const decodeConfig = Schema.decodeEffect(configJson);
const encodeConfig = Schema.encodeEffect(configJson);

class RelayConfigError extends Schema.TaggedError<RelayConfigError>()("RelayConfigError", {
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message() {
    return "Could not apply the desktop relay configuration.";
  }
}

export class DesktopAtomRelay extends Context.Service<
  DesktopAtomRelay,
  {
    readonly state: Effect.Effect<AtomRelayState | null>;
    readonly start: (url: URL) => Effect.Effect<void>;
    readonly stop: Effect.Effect<void>;
    readonly configure: (input: AtomRelayUpdate) => Effect.Effect<AtomRelayState, RelayConfigError>;
  }
>()("@t3tools/desktop/backend/DesktopAtomRelay") {}

const validate = (config: AtomRelayConfig) => {
  const origin = atomRelayOrigin(config.origin);
  return origin && isAtomRelayKey(config.key)
    ? Effect.succeed({ origin, key: config.key })
    : Effect.fail(new RelayConfigError());
};

export const layer = Layer.effect(
  DesktopAtomRelay,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment;
    const storage = yield* ElectronSafeStorage;
    const fs = yield* FileSystem.FileSystem;
    const policy = yield* DesktopManagedPolicy;
    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const path = `${environment.desktopSettingsPath}.atom-relay`;
    const lock = yield* Semaphore.make(1);
    const windows = environment.platform === "win32";
    const allowed = policy.read.pipe(
      Effect.map((p) => p?.document.limits?.clients?.includes("remote") ?? true),
      Effect.orElseSucceed(() => false),
    );
    let connector: ReturnType<typeof startAtomRelay> | undefined;
    let port: number | null = null;
    let inactive: AtomRelayState = { origin: null, status: "off" };
    const state = (): AtomRelayState => connector?.state() ?? inactive;
    function reset(next: AtomRelayState = { origin: null, status: "off" }) {
      connector?.stop();
      connector = undefined;
      inactive = next;
    }
    const stop = lock.withPermits(1)(
      Effect.sync(() => {
        port = null;
        reset();
      }),
    );
    yield* Effect.addFinalizer(() => stop);

    const readConfig = Effect.gen(function* () {
      const encoded = yield* fs.readFileString(path);
      const json = yield* storage.decryptString(Buffer.from(encoded, "base64"));
      return yield* decodeConfig(json);
    });

    function apply(config: AtomRelayConfig, paused: boolean, backendPort: number) {
      reset({ origin: config.origin, status: "paused" });
      if (!paused) connector = startAtomRelay(config, backendPort);
    }

    const restore = Effect.fn("desktop.atomRelay.restore")(function* (url: URL) {
      reset();
      port = null;
      if (!windows || url.hostname !== "127.0.0.1" || !Number(url.port)) return;
      port = Number(url.port);
      if (!(yield* fs.exists(path))) return;
      if (!(yield* allowed)) {
        reset({ origin: null, status: "blocked" });
        return;
      }
      const config = yield* readConfig;
      apply(yield* validate(config), config.paused === true, port);
    });

    const configure = Effect.fn("desktop.atomRelay.configure")(function* (input: AtomRelayUpdate) {
      if (!windows) return yield* new RelayConfigError();
      if (input === null) {
        yield* fs.remove(path, { force: true });
        reset();
      } else {
        const paused = input === "disconnect";
        if (
          port === null ||
          (!paused && !(yield* allowed)) ||
          !(yield* storage.isEncryptionAvailable)
        ) {
          return yield* new RelayConfigError();
        }
        const config = yield* validate(typeof input === "string" ? yield* readConfig : input);
        const encrypted = yield* storage.encryptString(yield* encodeConfig({ ...config, paused }));
        yield* writeFileStringAtomically({
          filePath: path,
          contents: Buffer.from(encrypted).toString("base64"),
        }).pipe(Effect.provideContext(services));
        apply(config, paused, port);
      }
      return state();
    });
    return DesktopAtomRelay.of({
      state: Effect.sync(() => (windows ? state() : null)),
      start: Effect.fn("DesktopAtomRelay.start")((url: URL) =>
        lock.withPermits(1)(
          restore(url).pipe(
            Effect.catch(() =>
              Effect.sync(() => {
                reset({ origin: null, status: "locked" });
              }),
            ),
          ),
        ),
      ),
      stop,
      configure: Effect.fn("DesktopAtomRelay.configure")((input: AtomRelayUpdate) =>
        lock.withPermits(1)(
          configure(input).pipe(Effect.mapError((cause) => new RelayConfigError({ cause }))),
        ),
      ),
    });
  }),
);
