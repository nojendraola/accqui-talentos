// Bearer-only identity for the v1 API.
//
// ── WHAT THESE TESTS ARE ACTUALLY GUARDING ──────────────────────────────────
// The bug this module exists to prevent cannot be seen by asserting a return
// value: a cookie-backed implementation returns `{ ok: true, userId }` for a
// browser request with NO bearer token at all, and every "happy path" assertion
// still passes. What distinguishes the two implementations is whether identity
// was resolved from the header — so the refusal tests here assert that the
// verifier was NEVER CALLED, and the success tests assert the EXACT token the
// verifier was handed. Those are the assertions with teeth.
//
// Every test injects the verifier. Nothing here reaches Supabase, no env var is
// read, and no test depends on a real JWT signature.

import { describe, expect, it } from "vitest";
import {
  classifyRejectedToken,
  isIdentityPlatformTokenVerdict,
  isTokenVerdict,
  parseBearerToken,
  resolveActor,
  selectBearerIdentityProvider,
  type TokenVerifier,
  type VerifyOutcome,
} from "@/lib/auth/actor";

const USER = "44444444-4444-4444-8444-444444444444";
const NOW_MS = Date.UTC(2026, 7, 13, 12, 0, 0);
const NOW_SECONDS = NOW_MS / 1000;

/** A structurally valid compact JWS carrying `payload`. The signature is junk —
 *  nothing in these tests verifies it, which is the point of the seam. */
function jwt(payload: Record<string, unknown> = {}): string {
  const seg = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return [
    seg({ alg: "HS256", typ: "JWT" }),
    seg(payload),
    "c2lnbmF0dXJlLXdoaWNoLW5vdGhpbmctaGVyZS1jaGVja3M",
  ].join(".");
}

/** A verifier that records how it was called. `calls` is the assertion that
 *  proves a refusal never touched the network. */
function spyVerifier(outcome: VerifyOutcome | Error = { verified: false }) {
  const calls: string[] = [];
  const verify: TokenVerifier = async (token) => {
    calls.push(token);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
  return { verify, calls };
}

function headers(value?: string | null): Headers {
  const h = new Headers();
  if (typeof value === "string") h.set("authorization", value);
  return h;
}

const at = () => NOW_MS;

describe("resolveActor — no credential reaches the verifier", () => {
  // If any of these ever calls the verifier, the module has grown a fallback.
  const refusals: Array<[label: string, header: string | undefined, reason: string]> = [
    ["absent header", undefined, "MISSING"],
    ["empty header", "", "MISSING"],
    ["whitespace-only header", "   ", "MISSING"],
    ["wrong scheme", "Basic x", "MALFORMED"],
    ["basic auth with credentials", "Basic dXNlcjpwYXNz", "MALFORMED"],
    ["scheme with no token", "Bearer", "MALFORMED"],
    ["empty bearer", "Bearer ", "MALFORMED"],
    ["bearer with only whitespace", "Bearer    ", "MALFORMED"],
    // The token shapes people actually send by mistake.
    ["opaque token, not a JWT", "Bearer not-a-jwt", "MALFORMED"],
    ["the literal string undefined", "Bearer undefined", "MALFORMED"],
    ["a UUID", `Bearer ${USER}`, "MALFORMED"],
    ["two segments", "Bearer aGVhZGVy.cGF5bG9hZA", "MALFORMED"],
    ["four segments", "Bearer aA.bA.cA.dA", "MALFORMED"],
    ["empty middle segment", "Bearer aA..cA", "MALFORMED"],
    // `alg: "none"` — an unsigned token never becomes a round trip.
    ["empty signature segment", "Bearer aA.bA.", "MALFORMED"],
    ["token containing a space", "Bearer aA.bA.cA extra", "MALFORMED"],
    ["non-base64url characters", "Bearer aA.b$A.cA", "MALFORMED"],
  ];

  for (const [label, header, reason] of refusals) {
    it(`refuses ${label}`, async () => {
      const spy = spyVerifier({ verified: true, userId: USER });
      const result = await resolveActor(headers(header), {
        verify: spy.verify,
        now: at,
      });

      expect(result).toEqual({ ok: false, reason });
      // The one that matters: a cookie fallback, or a stray network call on a
      // junk token, shows up here and nowhere else. The spy above would have
      // returned a SUCCESS if consulted, so this also proves the refusal did
      // not come from the verifier.
      expect(spy.calls).toEqual([]);
    });
  }
});

describe("resolveActor — a verified token", () => {
  it("returns the user id the verifier named", async () => {
    const spy = spyVerifier({ verified: true, userId: USER });
    const result = await resolveActor(headers(`Bearer ${jwt()}`), {
      verify: spy.verify,
      now: at,
    });

    expect(result).toEqual({ ok: true, userId: USER });
  });

  it("hands the verifier the bare token, with no scheme attached", async () => {
    const token = jwt({ sub: USER });
    const spy = spyVerifier({ verified: true, userId: USER });
    await resolveActor(headers(`Bearer ${token}`), {
      verify: spy.verify,
      now: at,
    });

    // A slice() off by the length of "Bearer" would still "work" against a
    // permissive fake and fail against GoTrue.
    expect(spy.calls).toEqual([token]);
  });

  it("accepts a lowercase scheme", async () => {
    // RFC 7235 §2.1 — the scheme is case-insensitive, and native HTTP stacks do
    // emit "bearer". An exact-case check 401s a whole client platform.
    const spy = spyVerifier({ verified: true, userId: USER });
    const result = await resolveActor(headers(`bearer ${jwt()}`), {
      verify: spy.verify,
      now: at,
    });

    expect(result).toEqual({ ok: true, userId: USER });
  });

  it("accepts a mixed-case scheme and extra whitespace", async () => {
    const token = jwt();
    const spy = spyVerifier({ verified: true, userId: USER });
    const result = await resolveActor(headers(`  BEARER   ${token}  `), {
      verify: spy.verify,
      now: at,
    });

    expect(result).toEqual({ ok: true, userId: USER });
    expect(spy.calls).toEqual([token]);
  });

  it("reads the header case-insensitively", async () => {
    const h = new Headers();
    h.set("Authorization", `Bearer ${jwt()}`);
    const spy = spyVerifier({ verified: true, userId: USER });

    expect(await resolveActor(h, { verify: spy.verify, now: at })).toEqual({
      ok: true,
      userId: USER,
    });
  });

  it("never reports success without a user id", async () => {
    // The seam is replaceable, so the boundary does not trust it. A
    // verified-but-nameless outcome must not become `{ ok: true, userId: "" }`,
    // which is the only shape here that would fail OPEN.
    const spy = spyVerifier({ verified: true, userId: "" });
    const result = await resolveActor(headers(`Bearer ${jwt()}`), {
      verify: spy.verify,
      now: at,
    });

    expect(result).toEqual({ ok: false, reason: "INVALID" });
  });
});

describe("resolveActor — a rejected token is labelled honestly", () => {
  const rejected = async (payload: Record<string, unknown>) =>
    resolveActor(headers(`Bearer ${jwt(payload)}`), {
      verify: spyVerifier({ verified: false }).verify,
      now: at,
    });

  it("reports EXPIRED when the token's own exp is past", async () => {
    expect(await rejected({ sub: USER, exp: NOW_SECONDS - 60 })).toEqual({
      ok: false,
      reason: "EXPIRED",
    });
  });

  it("reports INVALID when the token is still within its lifetime", async () => {
    // Rejected while unexpired means the signature or the user is the problem —
    // telling a native client to refresh here would loop it forever.
    expect(await rejected({ sub: USER, exp: NOW_SECONDS + 3600 })).toEqual({
      ok: false,
      reason: "INVALID",
    });
  });

  it("reports INVALID when there is no exp claim", async () => {
    expect(await rejected({ sub: USER })).toEqual({
      ok: false,
      reason: "INVALID",
    });
  });

  it("reports INVALID for a non-numeric exp", async () => {
    // A string exp would make `exp * 1000` NaN, and `NaN <= now` is false — so
    // this happens to land on INVALID either way. Pinned so a later refactor to
    // Number(exp) (where Number(null) is 0, i.e. "expired in 1970") is caught.
    expect(await rejected({ sub: USER, exp: "soon" })).toEqual({
      ok: false,
      reason: "INVALID",
    });
    expect(await rejected({ sub: USER, exp: null })).toEqual({
      ok: false,
      reason: "INVALID",
    });
  });

  it("survives a payload that is not JSON at all", async () => {
    // Structurally a JWS, semantically garbage. It must be a clean 401-shaped
    // refusal, never a thrown 500.
    const token = "aGVhZGVy.bm90LWpzb24.c2ln";
    const result = await resolveActor(headers(`Bearer ${token}`), {
      verify: spyVerifier({ verified: false }).verify,
      now: at,
    });

    expect(result).toEqual({ ok: false, reason: "INVALID" });
  });

  it("treats an exp exactly at now as expired", async () => {
    expect(await rejected({ exp: NOW_SECONDS })).toEqual({
      ok: false,
      reason: "EXPIRED",
    });
  });

  it("does not confuse seconds with milliseconds", async () => {
    // The classic: `exp` is seconds (RFC 7519 §4.1.4) and Date.now() is ms.
    // Comparing them raw makes every live token look decades expired.
    const live = { exp: NOW_SECONDS + 3600 };
    expect(await rejected(live)).toEqual({ ok: false, reason: "INVALID" });
    // Same instant expressed in ms would be ~2.4bn seconds in the future — so a
    // caller sending an ms-valued exp is simply not expired.
    expect(await rejected({ exp: NOW_MS })).toEqual({
      ok: false,
      reason: "INVALID",
    });
  });
});

describe("the failure result leaks nothing", () => {
  it("carries only ok and reason — never the token", async () => {
    const token = jwt({ sub: USER, exp: NOW_SECONDS - 1 });
    const result = await resolveActor(headers(`Bearer ${token}`), {
      verify: spyVerifier({ verified: false }).verify,
      now: at,
    });

    expect(Object.keys(result).sort()).toEqual(["ok", "reason"]);
    // The credential must not survive the function in any form — a `token`,
    // `raw` or `header` field added "for debugging" puts it into every error
    // body and log line that serialises this result.
    expect(JSON.stringify(result)).not.toContain(token);
    expect(JSON.stringify(result)).not.toContain(token.slice(0, 16));
  });

  it("carries only ok and userId on success", async () => {
    const token = jwt({ sub: USER });
    const result = await resolveActor(headers(`Bearer ${token}`), {
      verify: spyVerifier({ verified: true, userId: USER }).verify,
      now: at,
    });

    expect(Object.keys(result).sort()).toEqual(["ok", "userId"]);
    expect(JSON.stringify(result)).not.toContain(token.slice(0, 16));
  });

  it("propagates a verifier throw rather than calling it INVALID", async () => {
    // "We could not check" is not "the token is bad". Collapsing the two turns a
    // Supabase outage into a forced sign-out on every native client.
    const boom = new Error("auth unreachable");
    const spy = spyVerifier(boom);

    await expect(
      resolveActor(headers(`Bearer ${jwt()}`), { verify: spy.verify, now: at }),
    ).rejects.toThrow(boom);
  });
});

describe("parseBearerToken — the typed refusals", () => {
  it("distinguishes an absent credential from a badly-formed one", async () => {
    // MISSING means "you sent nothing"; MALFORMED means "you sent something that
    // is not a bearer JWT". Callers answer them differently (challenge vs. bug
    // report), so the split is part of the contract, not cosmetic.
    expect(parseBearerToken(null)).toEqual({ reason: "MISSING" });
    expect(parseBearerToken(undefined)).toEqual({ reason: "MISSING" });
    expect(parseBearerToken("")).toEqual({ reason: "MISSING" });
    expect(parseBearerToken("Basic x")).toEqual({ reason: "MALFORMED" });
    expect(parseBearerToken("Bearer ")).toEqual({ reason: "MALFORMED" });
  });

  it("refuses a non-string that slipped past the type", () => {
    // Header getters are untyped at runtime; String()-ing one of these would
    // invent a credential that was never sent.
    expect(parseBearerToken(42 as unknown as string)).toEqual({
      reason: "MISSING",
    });
    expect(parseBearerToken({} as unknown as string)).toEqual({
      reason: "MISSING",
    });
  });

  it("returns the token for a well-formed header", () => {
    const token = jwt();
    expect(parseBearerToken(`Bearer ${token}`)).toEqual({ token });
  });

  it("tolerates base64url padding", () => {
    // JWS compact forbids padding, but rejecting a padded token Auth would have
    // accepted breaks every request, while accepting one it rejects costs a
    // round trip. The asymmetry decides it.
    expect(parseBearerToken("Bearer aGVhZGVy.cGF5bG9hZA==.c2ln")).toEqual({
      token: "aGVhZGVy.cGF5bG9hZA==.c2ln",
    });
  });
});

describe("classifyRejectedToken — never throws, never grants", () => {
  const cases: Array<[label: string, token: string]> = [
    ["empty string", ""],
    ["no segments", "nonsense"],
    ["undecodable payload", "aA.!!!!.cA"],
    ["payload is valid base64 but not JSON", "aA.bm90LWpzb24.cA"],
    ["payload is a JSON array", `aA.${Buffer.from("[1,2]").toString("base64url")}.cA`],
    ["payload is JSON null", `aA.${Buffer.from("null").toString("base64url")}.cA`],
    ["payload is a bare number", `aA.${Buffer.from("7").toString("base64url")}.cA`],
  ];

  for (const [label, token] of cases) {
    it(`returns INVALID for ${label}`, () => {
      // The invariant: this function is reached only AFTER verification failed,
      // so its entire job is choosing a label. Anything it cannot read is
      // INVALID, and a throw here would turn a 401 into a 500.
      expect(classifyRejectedToken(token, NOW_MS)).toBe("INVALID");
    });
  }

  it("reads exp from a UTF-8 payload", () => {
    // Supabase access tokens embed user metadata, which is UTF-8. Decoding the
    // payload as latin1 text can mangle it into invalid JSON, silently
    // downgrading every expired token belonging to a user with a non-ASCII name.
    const token = jwt({ exp: NOW_SECONDS - 1, name: "Zoë Müller-Ødegård 東京" });
    expect(classifyRejectedToken(token, NOW_MS)).toBe("EXPIRED");
  });
});

describe("isTokenVerdict — an outage must not read as a bad token", () => {
  // This predicate decides whether a native client is told "your credential was
  // rejected" (sign out) or "we couldn't check" (retry). Getting it wrong in the
  // permissive direction signs out every user of the app at once, so the split
  // is pinned status by status rather than left to the SDK's own notion of
  // "retryable" — which, measured, covers neither 429 nor 500.

  it("treats 401/403/404 as a verdict on the credential", () => {
    // 401 = JWT rejected; 403/404 = the user behind it is gone or banned.
    expect(isTokenVerdict({ status: 401 })).toBe(true);
    expect(isTokenVerdict({ status: 403 })).toBe(true);
    expect(isTokenVerdict({ status: 404 })).toBe(true);
  });

  it("does NOT treat a 429 as a verdict", () => {
    // The regression that motivated the allowlist. Supabase rate-limits auth
    // endpoints, and auth-js does not classify 429 as retryable, so the obvious
    // `isAuthRetryableFetchError(error)` guard lets it through as "token bad" —
    // a rate limit that logs the entire fleet out.
    expect(isTokenVerdict({ status: 429 })).toBe(false);
  });

  it("does NOT treat a 500 as a verdict", () => {
    // Also absent from auth-js's NETWORK_ERROR_CODES, which starts at 502.
    expect(isTokenVerdict({ status: 500 })).toBe(false);
  });

  it("does NOT treat transport failures or gateway errors as a verdict", () => {
    // status 0 is what auth-js reports for a dead socket.
    for (const status of [0, 502, 503, 504, 520, 521, 522, 523, 524, 530]) {
      expect(isTokenVerdict({ status })).toBe(false);
    }
  });

  it("does NOT treat a missing status as a verdict", () => {
    // AuthUnknownError (an unparseable response body) carries no status. Not
    // getting an answer is not the same as getting a "no".
    expect(isTokenVerdict({})).toBe(false);
    expect(isTokenVerdict({ status: undefined })).toBe(false);
  });

  it("does NOT treat an unanticipated status as a verdict", () => {
    // The default direction matters more than any single case: a status neither
    // we nor the SDK expected must fail toward "retry", never toward sign-out.
    // Refusing the request either way, this can never admit anyone.
    for (const status of [400, 408, 418, 451, 501, 599]) {
      expect(isTokenVerdict({ status })).toBe(false);
    }
  });
});

describe("selectBearerIdentityProvider — dual-authority routing never grants", () => {
  const config = {
    supabaseUrl: "https://example.supabase.co/",
    identityPlatformProjectId: "accqui-rewards-production",
  };

  it("routes the exact Supabase issuer", () => {
    expect(
      selectBearerIdentityProvider(
        jwt({ iss: "https://example.supabase.co/auth/v1" }),
        config,
      ),
    ).toBe("supabase");
  });

  it("routes the exact Identity Platform issuer", () => {
    expect(
      selectBearerIdentityProvider(
        jwt({
          iss: "https://securetoken.google.com/accqui-rewards-production",
        }),
        config,
      ),
    ).toBe("identity-platform");
  });

  it("fails closed for lookalike, missing and unreadable issuers", () => {
    expect(
      selectBearerIdentityProvider(
        jwt({ iss: "https://example.supabase.co.evil.test/auth/v1" }),
        config,
      ),
    ).toBeNull();
    expect(selectBearerIdentityProvider(jwt({}), config)).toBeNull();
    expect(selectBearerIdentityProvider("aA.bm90LWpzb24.cA", config)).toBeNull();
  });
});

describe("isIdentityPlatformTokenVerdict — infrastructure failure remains retryable", () => {
  it("recognises token, tenant and user rejection codes", () => {
    for (const code of [
      "auth/argument-error",
      "auth/id-token-expired",
      "auth/id-token-revoked",
      "auth/invalid-id-token",
      "auth/mismatching-tenant-id",
      "auth/missing-issuer",
      "auth/user-disabled",
      "auth/user-not-found",
    ]) {
      expect(isIdentityPlatformTokenVerdict({ code })).toBe(true);
    }
  });

  it("does not turn IAM, quota, tenant configuration or network failures into sign-out", () => {
    for (const code of [
      "auth/insufficient-permission",
      "auth/internal-error",
      "auth/quota-exceeded",
      "auth/tenant-not-found",
      "app/network-error",
    ]) {
      expect(isIdentityPlatformTokenVerdict({ code })).toBe(false);
    }
    expect(isIdentityPlatformTokenVerdict(new Error("socket closed"))).toBe(false);
    expect(isIdentityPlatformTokenVerdict(null)).toBe(false);
  });
});
