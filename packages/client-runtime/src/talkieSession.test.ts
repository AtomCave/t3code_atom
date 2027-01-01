import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "@effect/vitest";
import type { summarizeTalkieReply } from "./voice-input/environment.ts";
import { isUsedInBackground } from "./connection/backgroundUse.ts";
import { BearerConnectionTarget, type PreparedConnection } from "./connection/model.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { v2Now, v2Projection } from "./state/orchestrationV2TestFixtures.ts";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "./state/threadState.ts";
import { createTalkieSession } from "./talkieSession.ts";

it.effect.each([
  { disconnect: false, headless: false },
  { disconnect: false, headless: true },
  { disconnect: true, headless: true },
])(
  "only speaks the hardware turn on its original connection (disconnect $disconnect, headless $headless)",
  ({ disconnect, headless }) =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const environmentId = EnvironmentId.make("desktop");
      const thread = v2Projection.thread;
      const prepared: PreparedConnection = {
        environmentId,
        label: "Desktop",
        httpBaseUrl: "https://example.test",
        socketUrl: "wss://example.test/ws",
        httpAuthorization: { _tag: "Bearer", token: "test" },
        target: new BearerConnectionTarget({
          environmentId,
          label: "Desktop",
          connectionId: "desktop",
        }),
      };
      const state = Atom.make<EnvironmentThreadState>({
        ...EMPTY_ENVIRONMENT_THREAD_STATE,
        status: "live",
        data: Option.some(v2Projection),
      });
      const sent = Promise.withResolvers<void>();
      const requests: string[] = [];
      const summarizing = Promise.withResolvers<ReturnType<typeof summarizeTalkieReply>>();
      const transcript = Promise.withResolvers<string>();
      const recognizing = Promise.withResolvers<ReturnType<typeof summarizeTalkieReply>>();
      const recognition = Promise.withResolvers<{ text: string }>();
      const summary = Promise.withResolvers<{ text: string; talkieCursor?: string }>();
      const done = Promise.withResolvers<void>();
      const playback: string[] = [];
      const phases: string[] = [];
      const client = HttpClient.make((request) => {
        if (request.body._tag === "Uint8Array")
          requests.push(new TextDecoder().decode(request.body.body));
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json(
              requests[0]?.includes("talkieRunId")
                ? { text: "", talkieCursor: "first" }
                : { text: "还剩一步。" },
            ),
          ),
        );
      });
      const messages: string[] = [];
      const session = createTalkieSession({
        registry,
        presentations: Atom.make(
          new Map([
            [
              environmentId,
              {
                entry: { target: prepared.target },
                connection: { phase: "connected" },
                serverConfig: { talkieThreadId: thread.id },
              } as EnvironmentPresentation,
            ],
          ]),
        ),
        state: () => state,
        prepared: () => Atom.make(Option.some(prepared)),
        uuid: () => "voice",
        hasScope: () => true,
        start: {
          label: "send",
          run: (_, target) =>
            Effect.sync(() => {
              messages.push(
                [target.environmentId, target.input.threadId, target.input.message.text].join("/"),
              );
              sent.resolve();
            }),
        },
        transcript: (payload) => transcript.resolve(payload),
        runSpeech: (effect, signal) => {
          if (!messages.length) {
            recognizing.resolve(effect);
            return recognition.promise;
          }
          signal.addEventListener("abort", () => done.resolve());
          if (requests.length === 1) {
            requests.push("first");
            return Promise.resolve({ text: "", talkieAudio: "AQID", talkieCursor: "second" });
          }
          if (requests.length === 2) {
            requests.push("second");
            return Promise.resolve({ text: "", talkieAudio: "BAUG" });
          }
          summarizing.resolve(effect);
          return summary.promise;
        },
        work: (payload) => phases.push(payload),
        speak: (payload) => {
          playback.push(payload);
          if (playback.length === 2) done.resolve();
        },
      });
      const snapshot = {
        status: "connected",
        voiceId: "press",
        activeId: "device",
        savedId: "device",
        devices: [],
        destination: "",
      };
      const input = JSON.stringify({ ...snapshot, buttonText: "检查进度" });
      try {
        session.store.receive(JSON.stringify({ ...snapshot, destination: "off" }));
        expect(isUsedInBackground(environmentId)).toBe(false);
        yield* Effect.promise(() => session.runButtonAudio("press", "AAABAA=="));
        session.store.receive(JSON.stringify({ ...snapshot, voiceId: "" }));
        expect(isUsedInBackground(environmentId)).toBe(true);
        session.store.receive(JSON.stringify(snapshot));
        expect(isUsedInBackground(environmentId)).toBe(true);
        const audio = JSON.stringify({ ...snapshot, pcm: "AAABAA==" });
        yield* Effect.promise(() => session.runButtonAudio("previous", "AAABAA=="));
        const task = headless ? session.runButtonAudio("press", "AAABAA==") : undefined;
        if (!headless) session.store.receive(audio);
        const upload = yield* Effect.promise(() => recognizing.promise);
        session.store.receive(audio);
        if (headless) yield* Effect.promise(() => session.runButtonAudio("press", "AAABAA=="));
        recognition.resolve(
          yield* upload.pipe(Effect.provideService(HttpClient.HttpClient, client)),
        );
        expect(JSON.parse(yield* Effect.promise(() => transcript.promise))).toEqual({
          voiceId: "press",
          text: "还剩一步。",
          issue: "",
        });
        expect(messages).toEqual([]);
        expect(requests).toHaveLength(1);
        expect(requests.shift()).toContain('"speechSource":"talkie"');
        session.store.receive(input);
        session.store.receive(input);
        yield* Effect.promise(() => sent.promise);
        expect(messages).toEqual([`desktop/${thread.id}/检查进度`]);
        const run: OrchestrationV2Run = {
          id: RunId.make("hardware"),
          threadId: thread.id,
          ordinal: 2,
          providerInstanceId: thread.providerInstanceId,
          modelSelection: thread.modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make("voice"),
          rootNodeId: null,
          activeAttemptId: null,
          status: "completed",
          requestedAt: v2Now,
          startedAt: v2Now,
          completedAt: v2Now,
          checkpointId: null,
          contextHandoffId: null,
        };
        registry.set(state, {
          ...registry.get(state),
          data: Option.some({
            ...v2Projection,
            runs: [
              run,
              { ...run, id: RunId.make("other"), userMessageId: MessageId.make("typed") },
            ],
          }),
        });
        const request = yield* Effect.promise(() => summarizing.promise);
        expect(phases).toEqual(
          ["RUN", "SUM"].map((phase) => JSON.stringify({ voiceId: "press", phase })),
        );
        const result = yield* request.pipe(Effect.provideService(HttpClient.HttpClient, client));
        expect(requests).toEqual([JSON.stringify({ talkieRunId: "hardware" })]);
        if (disconnect) {
          session.store.receive(JSON.stringify({ ...snapshot, status: "reconnecting" }));
          expect(session.store.getView().actions.map(({ action }) => action)).toEqual([
            "disconnect",
          ]);
          expect(isUsedInBackground(environmentId)).toBe(false);
          session.store.receive(
            JSON.stringify({ ...snapshot, voiceId: "", screenSeconds: 120, pttMode: "tap" }),
          );
          expect(session.store.getView().deviceSettings.map(({ selected }) => selected.id)).toEqual(
            ["tap", "120"],
          );
        }
        summary.resolve(result);
        yield* Effect.promise(() => done.promise);
        if (task) yield* Effect.promise(() => task);
        expect(isUsedInBackground(environmentId)).toBe(true);
        expect(playback).toEqual(
          disconnect
            ? []
            : [
                JSON.stringify({ voiceId: "press", audio: "AQID", more: true }),
                JSON.stringify({ voiceId: "press", audio: "BAUG", more: false }),
              ],
        );
      } finally {
        session.store.receive(JSON.stringify({ ...snapshot, status: "idle" }));
        expect(isUsedInBackground(environmentId)).toBe(false);
        registry.dispose();
      }
    }),
);
