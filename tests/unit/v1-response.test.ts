// The /v1 envelope.
//
// These tests guard a WIRE CONTRACT, not a function. A shipped mobile build
// keeps calling this API long after the code has moved on, so the assertions
// below are deliberately about the exact bytes a client parses — the presence
// and absence of top-level keys, the discriminant, the cache headers — rather
// than about the helpers being callable. Anything asserted here is something a
// client is entitled to rely on forever; changing one of these tests is
// changing the contract.
//
// Imports the envelope module ONLY. Reaching for a route here would drag in the
// actor and a service-role client, which is both slower and a different test.

import { describe, expect, it } from "vitest";
import {
  MINIMUM_SUPPORTED_CLIENT_BUILD,
  V1_API_VERSION,
  fail,
  ok,
  type ApiErrorCode,
} from "@/lib/api/v1/response";

/** What a client actually receives: status, parsed body, headers. */
async function wire(res: Response) {
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
    contentType: res.headers.get("content-type"),
    cacheControl: res.headers.get("cache-control"),
    vary: res.headers.get("vary"),
  };
}

describe("ok()", () => {
  it("returns 200 with the payload nested under data", async () => {
    const { status, body } = await wire(ok({ captureEnabled: true }));
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, data: { captureEnabled: true } });
  });

  it("is JSON", async () => {
    const { contentType } = await wire(ok({}));
    expect(contentType).toMatch(/application\/json/);
  });

  it("never carries an error key", async () => {
    // The teeth: a client may branch on `"error" in body` alone, so a success
    // must not contain the key even set to null.
    const { body } = await wire(ok({ error: "this is payload, not an envelope error" }));
    expect(Object.keys(body).sort()).toEqual(["data", "ok"]);
    expect("error" in body).toBe(false);
  });

  it("keeps falsy payloads addressable under data", async () => {
    // `data` must survive JSON serialisation for every falsy value a route
    // might legitimately return, or a client's `if (body.data)` and its
    // `"data" in body` disagree about whether a response was well-formed.
    for (const value of [false, 0, "", null, [], {}]) {
      const { body } = await wire(ok(value));
      expect("data" in body).toBe(true);
      expect(body.data).toEqual(value);
    }
  });

  it("emits data:null rather than dropping the key when handed undefined", async () => {
    // `JSON.stringify` deletes an undefined-valued key, so this would put
    // `{"ok":true}` on the wire — a body with no `data`, which the one parser
    // every client is promised reads as malformed. The signature forbids
    // `ok(undefined)`; the cast here is how it would actually arrive anyway
    // (an `any`, a JavaScript caller), and the wire must stay well-formed.
    const { body } = await wire(ok(undefined as unknown as null));
    expect("data" in body).toBe(true);
    expect(body.data).toBeNull();
  });
});

describe("fail()", () => {
  it("returns the status it was given, with code and message under error", async () => {
    const { status, body } = await wire(fail("UNAUTHENTICATED", 401, "Sign in to continue."));
    expect(status).toBe(401);
    expect(body).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
  });

  it("does not bind a code to one status", async () => {
    // FEATURE_DISABLED is a 403 when the person lacks the gate and a 503 when
    // the pipeline is off. The helper must not quietly normalise either.
    expect((await wire(fail("FEATURE_DISABLED", 403, "Not available."))).status).toBe(403);
    expect((await wire(fail("FEATURE_DISABLED", 503, "Not available."))).status).toBe(503);
  });

  it("never carries a data key", async () => {
    const { body } = await wire(fail("INTERNAL", 500, "Try again."));
    expect(Object.keys(body).sort()).toEqual(["error", "ok"]);
    expect("data" in body).toBe(false);
  });
});

describe("the envelope as a client parses it", () => {
  const codes: ApiErrorCode[] = [
    "UNAUTHENTICATED",
    "TOKEN_EXPIRED",
    "FORBIDDEN",
    "NOT_FOUND",
    "BAD_REQUEST",
    "CONFLICT",
    "RATE_LIMITED",
    "FEATURE_DISABLED",
    "UNAVAILABLE",
    "INTERNAL",
  ];

  it("is discriminable by the ok field alone, without reading the status", async () => {
    // The invariant with teeth: proxies and mobile HTTP stacks rewrite status
    // codes, so a parser that trusts the number can read a failure as a
    // success. `ok` must be sufficient on its own.
    const success = await wire(ok({ anything: 1 }));
    expect(success.body.ok).toBe(true);
    for (const code of codes) {
      const failure = await wire(fail(code, 400, "message"));
      expect(failure.body.ok).toBe(false);
      expect((failure.body.error as { code: string }).code).toBe(code);
    }
  });

  it("marks every response private and varying on Authorization", async () => {
    // Set by the helpers precisely so no route can forget: a shared cache here
    // would serve one signed-in person's answer to the next caller.
    for (const res of [ok({}), fail("FORBIDDEN", 403, "No.")]) {
      const { cacheControl, vary } = await wire(res);
      expect(cacheControl).toContain("private");
      expect(cacheControl).toContain("no-store");
      expect(vary).toContain("Authorization");
    }
  });
});

describe("the published contract constants", () => {
  it("names the version the path segment promises", () => {
    // A client compares this to the `/v1` it called; if they ever disagree it
    // is being served by something it does not understand.
    expect(V1_API_VERSION).toBe("v1");
  });

  it("publishes an ordered integer build floor", () => {
    // Never a semver string: builds are ordered and comparing version strings
    // on a phone is a bug generator.
    expect(Number.isInteger(MINIMUM_SUPPORTED_CLIENT_BUILD)).toBe(true);
    expect(MINIMUM_SUPPORTED_CLIENT_BUILD).toBeGreaterThan(0);
  });
});
