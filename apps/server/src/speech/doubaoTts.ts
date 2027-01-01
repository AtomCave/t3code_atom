import * as NodeBuffer from "node:buffer";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const endpoint = "https://voice.cn-beijing.volces.com/api/v3/text-to-speech";
const maxPcmBytes = 16_000 * 2 * 45;
const decodeChunk = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ event: Schema.Literal("ready") }),
      Schema.Struct({ event: Schema.Literal("audio"), audio: Schema.Uint8ArrayFromBase64 }),
      Schema.Struct({ event: Schema.Literal("alignment") }),
      Schema.Struct({
        event: Schema.Literal("final"),
        reason: Schema.Literal("TTS_STREAM_FINAL_REASON_CLOSED"),
        is_final: Schema.optional(Schema.Literal(true)),
      }),
      Schema.Struct({ event: Schema.Literal("error") }),
    ]),
  ),
);

class DoubaoTtsError extends Schema.TaggedError<DoubaoTtsError>()("DoubaoTtsError", {
  reason: Schema.Literals(["configuration", "transport", "http", "provider", "response"]),
  code: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {}

// A transport failure can carry the original request, including the API key and spoken text.
const transportError = (cause: unknown) =>
  new DoubaoTtsError({ reason: "transport", cause: Redacted.make(cause) });

export const synthesizeDoubao = Effect.fn("SpeechPostProcessing.doubao")(function* (input: {
  readonly text: string;
  readonly apiKey: string;
  readonly speaker: string;
  readonly requestId: string;
}) {
  const apiKey = input.apiKey.trim();
  const speaker = input.speaker.trim();
  const text = input.text.trim();
  if (!/^[!-~]+$/.test(apiKey) || !/^[A-Za-z0-9_-]+$/.test(speaker) || !text)
    return yield* new DoubaoTtsError({ reason: "configuration" });
  const http = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(`${endpoint}/${speaker}/streaming`).pipe(
    HttpClientRequest.setHeaders({
      "x-api-key": apiKey,
      "x-request-id": input.requestId,
    }),
    HttpClientRequest.bodyJsonUnsafe({
      text,
      model_id: "doubao-seed-tts-3.0",
      output_format: { format: "pcm", sample_rate: 16_000 },
    }),
  );
  const response = yield* http.execute(request).pipe(
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.mapError(transportError),
  );
  if (response.status !== 200)
    return yield* new DoubaoTtsError({ reason: "http", code: response.status });

  // HTTP chunks can split JSON lines. Only the terminal status confirms the last audio arrived.
  const pcm: Uint8Array[] = [];
  let wireBytes = 0;
  let pcmBytes = 0;
  let ready = false;
  let complete = false;
  yield* response.stream.pipe(
    Stream.mapError(transportError),
    Stream.tap((chunk) => {
      wireBytes += chunk.byteLength;
      return wireBytes > maxPcmBytes * 2
        ? Effect.fail(new DoubaoTtsError({ reason: "response" }))
        : Effect.void;
    }),
    Stream.decodeText,
    Stream.splitLines,
    Stream.runForEachWhile((line) => {
      if (!line.trim()) return Effect.succeed(true);
      const chunk = decodeChunk(line);
      if (chunk._tag === "None") return Effect.fail(new DoubaoTtsError({ reason: "response" }));
      const event = chunk.value;
      if (event.event === "error") return Effect.fail(new DoubaoTtsError({ reason: "provider" }));
      if (event.event === "ready" && !ready) {
        ready = true;
        return Effect.succeed(true);
      }
      if (!ready || event.event === "ready")
        return Effect.fail(new DoubaoTtsError({ reason: "response" }));
      if (event.event === "audio") {
        pcmBytes += event.audio.length;
        if (pcmBytes > maxPcmBytes) return Effect.fail(new DoubaoTtsError({ reason: "response" }));
        pcm.push(event.audio);
      }
      complete = event.event === "final";
      return Effect.succeed(!complete);
    }),
  );
  if (!complete || !pcmBytes || pcmBytes % 2 !== 0)
    return yield* new DoubaoTtsError({ reason: "response" });
  return NodeBuffer.Buffer.from(encodeSpeechWav({ s16le: NodeBuffer.Buffer.concat(pcm) }).buffer);
});
