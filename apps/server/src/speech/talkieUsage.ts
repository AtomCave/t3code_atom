import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../config.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const DailyUsage = Schema.fromJsonString(
  Schema.Struct({ date: Schema.String, characters: Count, billableCharacters: Count }),
);
const decodeUsage = Schema.decodeUnknownEffect(DailyUsage);
const encodeUsage = Schema.encodeEffect(DailyUsage);

export const makeTalkieUsage = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(stateDir, "talkie-doubao-usage.json");
  const lock = yield* Semaphore.make(1);

  const read = Effect.gen(function* () {
    const date = DateTime.formatIsoDate(
      DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal()),
    );
    const contents = yield* fs.readFileString(filePath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    );
    const previous = contents === undefined ? undefined : yield* decodeUsage(contents);
    return previous?.date === date ? previous : { date, characters: 0, billableCharacters: 0 };
  });

  const record = Effect.fn("TalkieUsage.record")(
    function* (text: string) {
      let { date, characters, billableCharacters } = yield* read;
      for (const character of text) {
        characters++;
        billableCharacters += /\p{Script=Han}/u.test(character) ? 2 : 1;
      }
      yield* writeFileStringAtomically({
        filePath,
        contents: yield* encodeUsage({ date, characters, billableCharacters }),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
    },
    lock.withPermits(1),
    Effect.ignore(),
  );

  const today = read.pipe(
    lock.withPermits(1),
    Effect.map((usage) => ({ ...usage, estimatedCny: (usage.billableCharacters * 1.5) / 10_000 })),
    Effect.orElseSucceed(() => null),
  );
  return { record, today };
});
