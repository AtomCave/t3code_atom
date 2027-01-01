import {
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  DEFAULT_TALKIE_VOICE_ID,
  DEFAULT_TALKIE_DOUBAO_VOICE_ID,
  type EnvironmentSpeechPostProcessingRequest,
  type EnvironmentSpeechPostProcessingResult,
  type TalkieBilling,
} from "@t3tools/contracts/speech";
import type { ServerSettings as Settings } from "@t3tools/contracts/settings";
import * as NodeBuffer from "node:buffer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { makeTalkieUsage } from "./talkieUsage.ts";
import { queryVolcengineBalance } from "./volcengineBalance.ts";
import { synthesizeDoubao } from "./doubaoTts.ts";
import { encodeTalkieAudio, talkieSegments } from "./talkieAudio.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { talkieAnswer, talkiePrompt, talkieSpeech, talkieThreadId } from "./talkie.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { buildTranscriptionPostProcessingPrompt } from "../textGeneration/TranscriptionPostProcessing.ts";
import { applySpeechAliases } from "./customWords.ts";
import { SpeechOperationError } from "./SpeechService.ts";

export class SpeechPostProcessing extends Context.Service<
  SpeechPostProcessing,
  {
    readonly billing: Effect.Effect<TalkieBilling, SpeechOperationError>;
    readonly process: (
      input: EnvironmentSpeechPostProcessingRequest,
    ) => Effect.Effect<EnvironmentSpeechPostProcessingResult, SpeechOperationError>;
  }
>()("t3/speech/postProcessing/SpeechPostProcessing") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const usage = yield* makeTalkieUsage;
  type Queue = { runId: string; provider: Settings["talkieTtsProvider"]; remaining: string[] };
  const parts = new Map<string, Queue & { expires: number }>();
  const next = Effect.fnUntraced(function* ({ runId, provider, remaining }: Queue) {
    if (!remaining.length) return {};
    const now = yield* Clock.currentTimeMillis;
    for (const [id, entry] of parts) if (entry.expires <= now) parts.delete(id);
    if (parts.size >= 32) parts.delete(parts.keys().next().value!);
    const talkieCursor = yield* random.uuidV4();
    parts.set(talkieCursor, { runId, provider, remaining, expires: now + 180_000 });
    return { talkieCursor };
  });
  const cosyVoice = Effect.fn("SpeechPostProcessing.cosyVoice")(function* (
    text: string,
    settings: Settings,
  ) {
    const request = HttpClientRequest.post("http://127.0.0.1:50000/inference_instruct").pipe(
      HttpClientRequest.bodyUrlParams({
        tts_text: text,
        spk_id: settings.talkieVoiceId || DEFAULT_TALKIE_VOICE_ID,
        instruct_text: settings.talkieVoiceInstruction,
      }),
    );
    const response = yield* http.execute(request);
    if (response.status !== 200 || !(Number(response.headers["content-length"]) <= 6_000_000)) {
      return yield* Effect.fail({
        _tag: "InvalidCosyVoiceResponse" as const,
        status: response.status,
      });
    }
    return NodeBuffer.Buffer.from(yield* response.arrayBuffer);
  });
  const synthesize = Effect.fn("SpeechPostProcessing.talkieTts")(
    function* (text: string, provider: Queue["provider"]) {
      const settings = yield* settingsService.getSettings;
      // Never move a queued local summary to a cloud service after a settings change.
      if (provider !== settings.talkieTtsProvider) {
        return yield* Effect.fail({ _tag: "TalkieProviderChanged" as const });
      }
      const wav =
        provider === "doubao"
          ? yield* synthesizeDoubao({
              text,
              apiKey: settings.cloudSpeechCredentials.doubao ?? "",
              speaker: settings.talkieDoubaoVoiceId || DEFAULT_TALKIE_DOUBAO_VOICE_ID,
              requestId: yield* random.uuidV4(),
            }).pipe(Effect.provideService(HttpClient.HttpClient, http))
          : yield* cosyVoice(text, settings);
      if (provider === "doubao") yield* usage.record(text);
      return yield* Effect.try({
        try: () => encodeTalkieAudio(wav).toString("base64"),
        catch: (cause) => ({ _tag: "InvalidTalkieAudio" as const, cause }),
      });
    },
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeout("90 seconds"),
  );
  const billing = Effect.fn("SpeechPostProcessing.billing")(
    function* () {
      const { cloudSpeechCredentials } = yield* settingsService.getSettings;
      const { volcengineAccessKeyId: accessKeyId, volcengineSecretAccessKey: secretAccessKey } =
        cloudSpeechCredentials;
      const balanceCny =
        accessKeyId && secretAccessKey
          ? yield* queryVolcengineBalance({ accessKeyId, secretAccessKey }).pipe(
              Effect.provideService(HttpClient.HttpClient, http),
              Effect.orElseSucceed(() => "unavailable" as const),
            )
          : ("unconfigured" as const);
      return { today: yield* usage.today, balanceCny };
    },
    Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
  );
  return SpeechPostProcessing.of({
    billing: billing(),
    process: Effect.fn("SpeechPostProcessing.process")(
      function* (input) {
        if ("talkieRunId" in input) {
          if (input.talkieCursor !== undefined) {
            const pending = parts.get(input.talkieCursor);
            if (
              !pending ||
              pending.runId !== input.talkieRunId ||
              pending.expires <= (yield* Clock.currentTimeMillis)
            )
              return yield* Effect.fail({ _tag: "ExpiredTalkieSegment" as const });
            parts.delete(input.talkieCursor);
            const talkieAudio = yield* synthesize(pending.remaining.shift()!, pending.provider);
            return { text: "", talkieAudio, ...(yield* next(pending)) };
          }
          const threadId = talkieThreadId(yield* environment.getEnvironmentId);
          const { runs, turnItems } = yield* projections.getThreadRecords(
            threadId,
            ["runs", "turnItems"],
            {
              runIds: [input.talkieRunId],
              turnItemRunIds: [input.talkieRunId],
              turnItemTypes: ["assistant_message"],
            },
          );
          const run = runs.find((candidate) => candidate.id === input.talkieRunId);
          if (run?.status !== "completed") return { text: "" };
          const answer = talkieAnswer(turnItems, run);
          const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-talkie-" });
          const settings = yield* settingsService.getSettings;
          const modelSelection =
            settings.talkieSummaryModelSelection ??
            resolveSpeechPostProcessingModelSelection(
              settings,
              yield* providerRegistry.getProviders,
            );
          const summarize = (retry: boolean) =>
            textGeneration
              .generateTranscriptionPostProcessing({
                cwd,
                prompt: talkiePrompt(answer, settings.talkieSummaryPrompt, retry),
                allowProviderFallback: !settings.talkieSummaryModelSelection,
                modelSelection,
              })
              .pipe(
                Effect.timeout("25 seconds"),
                Effect.map(({ transcription }) => talkieSpeech(transcription)),
                Effect.filterOrFail(
                  (text) => text.length > 0,
                  () => ({ _tag: "InvalidTalkieSummary" as const }),
                ),
              );
          const text = yield* summarize(false).pipe(Effect.catch(() => summarize(true)));
          return {
            text: "",
            ...(yield* next({
              runId: input.talkieRunId,
              provider: settings.talkieTtsProvider,
              remaining: talkieSegments(text),
            })),
          };
        }
        if (input.transcript.trim().length === 0) return { text: input.transcript };
        const settings = yield* settingsService.getSettings;
        const providers = yield* providerRegistry.getProviders;
        const { mode, customInstructions } = input.options.speechPostProcessingPrompt;
        const instructions =
          (mode === "custom" ? customInstructions.trim() : "") ||
          DEFAULT_SPEECH_POST_PROCESSING_PROMPT;
        // Providers run in a working directory; cleanup must not read a checkout.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-voice-cleanup-" });
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildTranscriptionPostProcessingPrompt(
            instructions,
            input.transcript,
            input.draft,
            input.options.speechCorrectionWord,
          ),
          modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
        });
        const text = generated.transcription.trim();
        return {
          text:
            text.length > 0
              ? applySpeechAliases(text, input.options.speechCustomWords)
              : input.transcript,
        };
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
  });
});

export const layer = Layer.effect(SpeechPostProcessing, make).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(NodeCrypto.layer),
);
