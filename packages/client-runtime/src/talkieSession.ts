import { AuthOrchestrationOperateScope, type AuthEnvironmentScope } from "@t3tools/contracts/auth";
import { MessageId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentSpeechPostProcessingResult,
} from "@t3tools/contracts/speech";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";
import { setBackgroundUse } from "./connection/backgroundUse.ts";
import type { PreparedConnection } from "./connection/model.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import type { StartThreadTurnInput } from "./operations/commands.ts";
import type { AtomCommand } from "./state/runtime.ts";
import type { EnvironmentThreadState } from "./state/threadState.ts";
import { createTalkieStore, type TalkieState } from "./talkie.ts";
import { summarizeTalkieReply, transcribeEnvironmentPcm } from "./voice-input/environment.ts";

interface TalkieClient<E> {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly presentations: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly prepared: (id: EnvironmentId) => Atom.Atom<Option.Option<PreparedConnection>>;
  readonly hasScope: (id: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
  readonly state: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadState>;
  readonly start: AtomCommand<
    { environmentId: EnvironmentId; input: StartThreadTurnInput },
    unknown,
    E
  >;
  readonly uuid: () => string;
  readonly runSpeech: (
    effect: ReturnType<typeof summarizeTalkieReply>,
    signal: AbortSignal,
  ) => Promise<EnvironmentSpeechPostProcessingResult>;
  readonly transcript: (payload: string) => void;
  readonly work: (payload: string) => void;
  readonly speak: (payload: string) => void;
}

const copy = {
  title: msg("Voice conversation"),
  hint: msg(
    "Your desktop transcribes recordings, summarizes replies and generates speech. Your phone forwards the audio to AI Talkie.",
  ),
  unavailable: msg("Connect to a desktop with AI Talkie enabled."),
  select: msg("Choose a desktop for AI Talkie."),
  off: msg("Stop sending transcripts"),
  failed: msg("Check AI Talkie on your desktop. The message or reply could not be delivered."),
  voice: msg(
    "Could not play the audio from your desktop. Check speech synthesis settings on your desktop and the device connection.",
  ),
  waiting: msg("Waiting for the agent…"),
  summary: msg("Summarizing reply…"),
};

function desktops(presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>) {
  return Array.from(presentations, ([environmentId, env]) => {
    const threadId = env.serverConfig?.talkieThreadId;
    return threadId
      ? {
          environmentId,
          threadId,
          label: env.entry.target.label,
          connected: env.connection.phase === "connected",
        }
      : null;
  }).filter((host) => host !== null);
}

function selected(hosts: ReturnType<typeof desktops>, destination: string) {
  return destination === "" && hosts.length === 1
    ? hosts[0]
    : hosts.find((h) => h.environmentId === destination);
}

export function talkieSettings(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
  destination: string,
  status: string,
  speechFailed: boolean,
) {
  const hosts = desktops(presentations);
  const current = selected(hosts, destination);
  return {
    title: copy.title,
    hint: copy.hint,
    status:
      destination === "off"
        ? msg("Off")
        : speechFailed
          ? copy.voice
          : status ||
            (current?.connected ? "" : !hosts.length || current ? copy.unavailable : copy.select),
    current: current?.label ?? "AI Talkie",
    rows: [
      ...hosts
        .filter((h) => h.connected && h !== current)
        .map((h) => ({ id: h.environmentId as string, label: h.label })),
      ...(destination !== "off" ? [{ id: "off", label: copy.off }] : []),
    ],
  };
}

export function createTalkieSession<E>(client: TalkieClient<E>, supported = true) {
  const { registry } = client;
  let voiceId = "";
  let host: ReturnType<typeof selected>;
  let submitted = false;
  let uploaded = false;
  let active: AbortController | undefined;
  let status = "";
  const background = Symbol("AI Talkie");
  let destination: string | undefined;
  let unsubscribe: (() => void) | undefined;
  let finishButton: (() => void) | undefined;

  function trackDesktop(next: string | undefined) {
    if (destination === next) return;
    destination = next;
    unsubscribe?.();
    unsubscribe = undefined;
    if (next === undefined) {
      setBackgroundUse(background, []);
      return;
    }
    let last: EnvironmentId | undefined | null = null;
    unsubscribe = registry.subscribe(
      client.presentations,
      (presentations) => {
        const current = selected(desktops(presentations), next)?.environmentId;
        if (current === last) return;
        last = current;
        setBackgroundUse(background, current ? [current] : []);
      },
      { immediate: true },
    );
  }

  function endButton() {
    finishButton?.();
    finishButton = undefined;
  }
  const listeners = new Set<() => void>();
  function show(next: string) {
    if (status === next) return;
    status = next;
    for (const notify of listeners) notify();
  }

  function deliver(target: ScopedThreadRef, text: string, id: string) {
    const { environmentId, threadId } = target;
    const messageId = MessageId.make(client.uuid());
    const controller = new AbortController();
    active = controller;
    const work = (phase: "RUN" | "SUM" | "END") => {
      if (!controller.signal.aborted) client.work(JSON.stringify({ voiceId: id, phase }));
    };
    const projection = AtomRegistry.toStream(registry, client.state(target)).pipe(
      Stream.filter((state) => state.status === "live" || state.status === "deleted"),
      Stream.mapEffect((state) => {
        const data = Option.getOrNull(state.data);
        return state.status === "live" &&
          data &&
          data.thread.id === threadId &&
          !data.thread.archivedAt &&
          !data.thread.deletedAt &&
          client.hasScope(environmentId, AuthOrchestrationOperateScope)
          ? Effect.succeed(data)
          : Effect.fail("unavailable");
      }),
    );
    const forwardAudio = (audio: string, more: boolean) =>
      client.speak(JSON.stringify({ voiceId: id, audio, more }));
    const task = Effect.gen(function* () {
      const { thread } = yield* projection.pipe(
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
        Effect.timeout("15 seconds"),
      );
      yield* client.start.run(registry, {
        environmentId,
        input: {
          threadId,
          creationSource: "mobile",
          message: { messageId, role: "user", text, attachments: [] },
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          dispatchMode: "queue",
          resendAfterSocketLoss: false,
        },
      });
      work("RUN");
      const run = yield* projection.pipe(
        Stream.map((data) => data.runs.findLast((r) => r.userMessageId === messageId)),
        Stream.filter((r) => r !== undefined),
        Stream.filter((r) =>
          ["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(r.status),
        ),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      if (run.status === "failed") return yield* Effect.fail("turn failed");
      if (run.status !== "completed") return false;
      work("SUM");
      show(copy.summary);
      const prepared = yield* Effect.fromOption(registry.get(client.prepared(environmentId)));
      const request = (cursor?: string) =>
        Effect.tryPromise({
          try: (signal) => client.runSpeech(summarizeTalkieReply(prepared, run.id, cursor), signal),
          catch: () => (cursor ? "audio failed" : "summary failed"),
        }).pipe(Effect.timeout("105 seconds"));
      let cursor = (yield* request()).talkieCursor;
      if (!cursor) return yield* Effect.fail("missing summary");
      while (cursor) {
        const result: EnvironmentSpeechPostProcessingResult = yield* request(cursor);
        if (!result.talkieAudio) return yield* Effect.fail("missing audio");
        cursor = result.talkieCursor;
        if (controller.signal.aborted) return false;
        forwardAudio(result.talkieAudio, Boolean(cursor));
      }
      return true;
    });
    show(copy.waiting);
    function finish(sent: boolean, failed = false) {
      if (controller.signal.aborted) return;
      active = undefined;
      show(failed ? copy.failed : "");
      if (!sent) work("END");
      endButton();
    }
    void Effect.runPromise(task.pipe(Effect.timeout("30 minutes")), {
      signal: controller.signal,
    }).then(
      (speech) => finish(speech),
      () => finish(false, true),
    );
  }

  function transcribe(id: string, encoded: string) {
    const target = host;
    const finish = (text: string, issue = "") => {
      if (voiceId !== id) return;
      active = undefined;
      client.transcript(JSON.stringify({ voiceId: id, text, issue }));
      if (issue || !text.trim()) endButton();
    };
    if (!target?.connected) return finish("", "network");
    const { environmentId } = target;
    const prepared = Option.getOrNull(registry.get(client.prepared(environmentId)));
    if (!prepared) return finish("", "network");
    const allowed = () =>
      voiceId === id && client.hasScope(environmentId, AuthOrchestrationOperateScope);
    if (!allowed()) return finish("", "auth");
    const pcm = Base64.decode(encoded);
    if (Result.isFailure(pcm) || !pcm.success.length || pcm.success.length % 2)
      return finish("", "capture");
    const controller = new AbortController();
    active = controller;
    const request = transcribeEnvironmentPcm(
      prepared,
      { s16le: pcm.success },
      {
        ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
        speechSource: "talkie",
        speechLanguage: "zh",
        speechRemoveFillerWords: false,
      },
      allowed,
    );
    void client.runSpeech(request, controller.signal).then(
      ({ text }) => finish(text),
      () => finish("", "asr"),
    );
  }

  function receive(state: TalkieState) {
    const enabled = state.status === "connected" && state.destination !== "off";
    trackDesktop(enabled ? (state.destination ?? "") : undefined);
    const id = enabled ? (state.voiceId ?? "") : "";
    if (id !== voiceId) {
      endButton();
      active?.abort();
      active = undefined;
      voiceId = id;
      submitted = false;
      uploaded = false;
      show("");
      host = id
        ? selected(desktops(registry.get(client.presentations)), state.destination ?? "")
        : undefined;
    }
    if (!id) return;
    if (state.pcm && !uploaded) {
      uploaded = true;
      return transcribe(id, state.pcm);
    }
    const text = state.buttonText?.trim();
    if (submitted || !text) return;
    submitted = true;
    if (!host?.connected || !client.hasScope(host.environmentId, AuthOrchestrationOperateScope)) {
      show(copy.failed);
      endButton();
      return;
    }
    deliver(host, text, id);
  }
  return {
    store: createTalkieStore(supported, receive),
    runButtonAudio(id: string, pcm: string): Promise<void> {
      if (!id || id !== voiceId || uploaded) return Promise.resolve();
      uploaded = true;
      return new Promise((resolve) => {
        finishButton = resolve;
        transcribe(id, pcm);
      });
    },
    getStatus: () => status,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
}
