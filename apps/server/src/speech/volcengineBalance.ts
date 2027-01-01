// oxlint-disable-next-line effecttsgo/node-builtin-import -- Sign Volcengine's canonical request synchronously with Node's SHA-256 and HMAC primitives.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const host = "billing.volcengineapi.com";
const query = "Action=QueryBalanceAcct&Version=2022-01-01";
const signedHeaders = "host;x-date";
const maxBodyBytes = 64 * 1024;

class VolcengineBalanceError extends Schema.TaggedError<VolcengineBalanceError>()(
  "VolcengineBalanceError",
  { reason: Schema.Literals(["configuration", "denied", "unavailable", "response", "timeout"]) },
) {}

const decodeBalance = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      ResponseMetadata: Schema.Struct({ Error: Schema.optionalKey(Schema.Never) }),
      Result: Schema.Struct({
        AvailableBalance: Schema.String.check(Schema.isPattern(/^-?\d+(?:\.\d+)?$/)).pipe(
          Schema.decodeTo(Schema.FiniteFromString),
        ),
      }),
    }),
  ),
);

function authorization(accessKeyId: string, secretAccessKey: string, timestamp: string) {
  const scope = [timestamp.slice(0, 8), "cn-beijing", "billing", "request"];
  const canonical = [
    "GET",
    "/",
    query,
    `host:${host}\nx-date:${timestamp}\n`,
    signedHeaders,
    NodeCrypto.hash("sha256", "", "hex"),
  ].join("\n");
  const message = [
    "HMAC-SHA256",
    timestamp,
    scope.join("/"),
    NodeCrypto.hash("sha256", canonical, "hex"),
  ].join("\n");
  let key: string | Uint8Array = secretAccessKey;
  for (const part of scope) key = NodeCrypto.createHmac("sha256", key).update(part).digest();
  const signature = NodeCrypto.createHmac("sha256", key).update(message).digest("hex");
  return `HMAC-SHA256 Credential=${accessKeyId}/${scope.join("/")}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

export const queryVolcengineBalance = Effect.fn("Speech.queryVolcengineBalance")(
  function* (input: { readonly accessKeyId: string; readonly secretAccessKey: string }) {
    const accessKeyId = input.accessKeyId.trim();
    const secretAccessKey = input.secretAccessKey.trim();
    if (!/^[A-Za-z0-9_+=-]+$/.test(accessKeyId) || !/^[!-~]+$/.test(secretAccessKey))
      return yield* new VolcengineBalanceError({ reason: "configuration" });
    const http = yield* HttpClient.HttpClient;
    const timestamp = DateTime.formatIso(yield* DateTime.now).replace(/[-:]|\.\d{3}/g, "");
    const request = HttpClientRequest.get(`https://${host}/?${query}`).pipe(
      HttpClientRequest.setHeaders({
        "x-date": timestamp,
        authorization: authorization(accessKeyId, secretAccessKey, timestamp),
      }),
    );
    // Transport errors retain the signed request. Only the category may leave this adapter.
    const unavailable = new VolcengineBalanceError({ reason: "unavailable" });
    const response = yield* http.execute(request).pipe(Effect.mapError(() => unavailable));
    if (response.status === 401 || response.status === 403)
      return yield* new VolcengineBalanceError({ reason: "denied" });
    if (response.status !== 200) return yield* unavailable;

    let bytes = 0;
    const text = yield* response.stream.pipe(
      Stream.mapError(() => unavailable),
      Stream.tap((chunk) => {
        bytes += chunk.byteLength;
        return bytes > maxBodyBytes
          ? Effect.fail(new VolcengineBalanceError({ reason: "response" }))
          : Effect.void;
      }),
      Stream.decodeText,
      Stream.runFold(
        () => "",
        (body, part) => body + part,
      ),
    );
    const decoded = decodeBalance(text);
    if (decoded._tag === "None") return yield* new VolcengineBalanceError({ reason: "response" });
    return decoded.value.Result.AvailableBalance;
  },
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.timeoutOrElse({
    duration: "10 seconds",
    orElse: () => Effect.fail(new VolcengineBalanceError({ reason: "timeout" })),
  }),
);
