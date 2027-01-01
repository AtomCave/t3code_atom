import { it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, vi } from "vite-plus/test";
import { queryVolcengineBalance } from "./volcengineBalance.ts";

const credentials = { accessKeyId: "AKLTmock123", secretAccessKey: "example-private-key" };

it.effect("signs QueryBalanceAcct and keeps a negative available balance separate from cash", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(
      DateTime.toEpochMillis(DateTime.makeUnsafe("2025-03-29T18:09:37.650Z")),
    );
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe(
        "https://billing.volcengineapi.com/?Action=QueryBalanceAcct&Version=2022-01-01",
      );
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);
      expect(headers.get("x-date")).toBe("20250329T180937Z");
      expect(headers.get("authorization")).toBe(
        "HMAC-SHA256 Credential=AKLTmock123/20250329/cn-beijing/billing/request, SignedHeaders=host;x-date, Signature=8e69e9ec04b29d1208278120596062cfcc98d3a3eab521a5932c27c15f1d7648",
      );
      return Response.json({
        ResponseMetadata: { Action: "QueryBalanceAcct" },
        Result: { AvailableBalance: "-1.04", CashBalance: "71.03" },
      });
    });
    const balance = yield* queryVolcengineBalance(credentials).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, upstream),
    );
    expect(balance).toBe(-1.04);
  }),
);

it.effect("keeps signed requests and remote errors private and rejects invalid balances", () =>
  Effect.gen(function* () {
    const sensitive = credentials.accessKeyId + " " + credentials.secretAccessKey;
    const upstream = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error(sensitive))
      .mockResolvedValueOnce(new Response(sensitive, { status: 403 }))
      .mockResolvedValueOnce(
        Response.json({
          ResponseMetadata: { Error: { Message: sensitive } },
          Result: { AvailableBalance: "0.00" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ ResponseMetadata: {}, Result: { AvailableBalance: "" } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ResponseMetadata: {},
          Result: { AvailableBalance: "0.00", padding: "x".repeat(65_536) },
        }),
      );
    const missing = yield* queryVolcengineBalance({
      ...credentials,
      secretAccessKey: "••••••",
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, upstream),
      Effect.flip,
    );
    expect(missing.reason).toBe("configuration");
    expect(upstream).not.toHaveBeenCalled();
    const failure = queryVolcengineBalance(credentials).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, upstream),
      Effect.flip,
    );
    for (const reason of ["unavailable", "denied", "response", "response", "response"]) {
      const error = yield* failure;
      expect(error.reason).toBe(reason);
      expect(JSON.stringify(error)).not.toContain(credentials.accessKeyId);
      expect(JSON.stringify(error)).not.toContain(credentials.secretAccessKey);
    }
  }),
);
