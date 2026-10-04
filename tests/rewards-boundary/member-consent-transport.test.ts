// Mocked transport boundary only: no real credentials, Auth, HTTP, DB or receipts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { RewardsApiCredentialError } from "@/lib/rewards/api-credential";
import { createMemberConsentTransport, MemberConsentTransportError } from "@/lib/rewards/member-consents";

const digest = "a".repeat(64);
const key = "abf5a612-385d-4780-a580-41972022799b";
const origin = "https://api.example.test";
const secret = "synthetic-memory-only-bearer";
const rawDetail = "private-sql-and-identity-must-not-escape";
const onboarding = { mode: "onboarding", documentSet: digest, idempotencyKey: key,
  choices: { termsAccepted: true, privacyAcknowledged: true, marketingEmail: false } };
const preferences = { mode: "preferences", documentSet: digest, idempotencyKey: key, choices: { marketingEmail: false } };
function snapshot() {
  return { status: "available", documentSet: digest, documents: [
    { purpose: "terms_acceptance", version: "synthetic-v1", sha256: digest, href: "/terms", title: "Synthetic terms" },
    { purpose: "privacy_acknowledgement", version: "synthetic-v1", sha256: digest, href: "/privacy", title: "Synthetic privacy notice" },
    { purpose: "promotional_email", version: "synthetic-v1", sha256: digest, href: "/legal/marketing", title: "Synthetic email notice" },
  ], choices: { ...onboarding.choices } };
}
function fixture() {
  const dependencies = {
    enabled: vi.fn(() => true), origin: vi.fn(() => origin),
    credential: vi.fn(async () => secret), actionOrigin: vi.fn(async () => {}),
    fetch: vi.fn<typeof globalThis.fetch>(),
  };
  return { ...dependencies, transport: createMemberConsentTransport(dependencies) };
}
async function safeFailure(promise: Promise<unknown>, code: MemberConsentTransportError["code"]) {
  const result = await promise.then(() => null, (error: unknown) => error);
  expect(result).toBeInstanceOf(MemberConsentTransportError);
  expect(result).toMatchObject({ code, message: "Your choices could not be confirmed." });
  expect(String(result)).not.toContain(rawDetail);
  expect(String(result)).not.toContain(secret);
  expect(result).not.toHaveProperty("cause");
}
afterEach(() => vi.restoreAllMocks());

describe("member consent transport (offline DI, not authentication proof)", () => {
  it("disabled reads and writes do not obtain credentials, origin, headers or fetch", async () => {
    const f = fixture(); f.enabled.mockReturnValue(false);
    await safeFailure(f.transport.snapshot(), "disabled");
    await safeFailure(f.transport.save(onboarding), "disabled");
    await safeFailure(f.transport.save({ ...onboarding, memberId: key }), "disabled");
    for (const dependency of [f.origin, f.credential, f.actionOrigin, f.fetch]) expect(dependency).not.toHaveBeenCalled();
  });

  it.each(["memberId", "uid", "requestId", "recordedAt", "source", "documents", "next"])("rejects input field %s before origin/auth/fetch", async (field) => {
    const f = fixture();
    await safeFailure(f.transport.save({ ...onboarding, [field]: rawDetail }), "invalid");
    expect(f.actionOrigin).not.toHaveBeenCalled(); expect(f.credential).not.toHaveBeenCalled(); expect(f.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { ...onboarding, idempotencyKey: "invalid" }, { ...onboarding, documentSet: "A".repeat(64) },
    { ...onboarding, choices: { ...onboarding.choices, termsAccepted: false } },
    { ...onboarding, choices: { ...onboarding.choices, marketingEmail: "false" } },
    { ...onboarding, choices: { ...onboarding.choices, memberId: key } },
    { ...preferences, choices: onboarding.choices }, null, [],
  ])("strictly rejects malformed save input without transport", async (input) => {
    const f = fixture(); await safeFailure(f.transport.save(input), "invalid");
    expect(f.actionOrigin).not.toHaveBeenCalled(); expect(f.credential).not.toHaveBeenCalled(); expect(f.fetch).not.toHaveBeenCalled();
  });

  it("refuses the mutation origin before credential retrieval or fetch", async () => {
    const f = fixture(); f.actionOrigin.mockRejectedValue(new MemberConsentTransportError("origin"));
    await safeFailure(f.transport.save(onboarding), "origin");
    expect(f.actionOrigin).toHaveBeenCalledTimes(1); expect(f.credential).not.toHaveBeenCalled(); expect(f.fetch).not.toHaveBeenCalled();
  });

  it("sanitizes an unknown origin-check exception without contacting the API", async () => {
    const f = fixture(); f.actionOrigin.mockRejectedValue(new Error(rawDetail));
    await safeFailure(f.transport.save(onboarding), "unavailable");
    expect(f.credential).not.toHaveBeenCalled(); expect(f.fetch).not.toHaveBeenCalled();
  });

  it.each(["unauthenticated", "unavailable"] as const)("refuses credential %s with safe public error", async (reason) => {
    const f = fixture(); f.credential.mockRejectedValue(new RewardsApiCredentialError(reason));
    await safeFailure(f.transport.snapshot(), reason === "unauthenticated" ? "authentication" : "unavailable");
    await safeFailure(f.transport.save(onboarding), reason === "unauthenticated" ? "authentication" : "unavailable");
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("does not expose unknown credential failure details", async () => {
    const f = fixture(); f.credential.mockRejectedValue(new Error(rawDetail));
    await safeFailure(f.transport.snapshot(), "unavailable"); expect(f.fetch).not.toHaveBeenCalled();
  });

  it("does not fetch when the configured-origin resolver refuses", async () => {
    const f = fixture(); f.origin.mockImplementation(() => { throw new MemberConsentTransportError("unavailable"); });
    await safeFailure(f.transport.snapshot(), "unavailable"); expect(f.fetch).not.toHaveBeenCalled();
  });

  it("returns only the strict owned display DTO on the fixed own-member GET", async () => {
    const f = fixture(); const body = snapshot(); f.fetch.mockResolvedValue(Response.json(body));
    await expect(f.transport.snapshot()).resolves.toEqual(body);
    expect(f.fetch).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/member-consents/me`, expect.objectContaining({
      method: "GET", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
      headers: { authorization: `Bearer ${secret}`, accept: "application/json", "cache-control": "private, no-store" },
    }));
    expect(f.fetch.mock.calls[0][1]).not.toHaveProperty("body"); expect(f.actionOrigin).not.toHaveBeenCalled();
  });

  it.each(["memberId", "uid", "requestId", "recordedAt"])("refuses snapshot ownership field %s, never silently strips it", async (field) => {
    const f = fixture(); f.fetch.mockResolvedValue(Response.json({ ...snapshot(), [field]: rawDetail }));
    await safeFailure(f.transport.snapshot(), "unavailable");
  });

  it("rejects nested metadata and role-inappropriate policy links", async () => {
    for (const body of [
      { ...snapshot(), choices: { ...onboarding.choices, memberId: key } },
      { ...snapshot(), documents: snapshot().documents.map((doc, index) => index === 0 ? { ...doc, recordedAt: rawDetail } : doc) },
      { ...snapshot(), documents: snapshot().documents.map((doc, index) => index === 0 ? { ...doc, href: "/privacy" } : doc) },
    ]) {
      const f = fixture(); f.fetch.mockResolvedValue(Response.json(body)); await safeFailure(f.transport.snapshot(), "unavailable");
    }
  });

  it.each([onboarding, preferences])("PUTs only choices/documentSet for $mode with a UUID header", async (input) => {
    const f = fixture(); f.fetch.mockResolvedValue(Response.json({ status: "saved", choices: onboarding.choices }));
    await expect(f.transport.save(input)).resolves.toEqual({ status: "saved", choices: onboarding.choices });
    expect(f.fetch).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/member-consents/${input.mode}`, expect.objectContaining({
      method: "PUT", cache: "no-store", redirect: "error", headers: expect.objectContaining({
        authorization: `Bearer ${secret}`, "idempotency-key": key, "content-type": "application/json", "cache-control": "private, no-store",
      }),
    }));
    expect(JSON.parse(String(f.fetch.mock.calls[0][1]?.body))).toEqual({ ...input.choices, documentSet: digest });
    expect(f.actionOrigin).toHaveBeenCalledTimes(1); expect(f.credential).toHaveBeenCalledTimes(1);
  });

  it("installs the explicit 10-second signal and redirect refusal without automatic retry", async () => {
    const signal = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(signal);
    const f = fixture(); f.fetch.mockRejectedValue(new TypeError(rawDetail));
    await safeFailure(f.transport.save(onboarding), "unavailable");
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
    expect(f.fetch.mock.calls[0][1]).toMatchObject({ signal, redirect: "error", cache: "no-store" });
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it("an explicit unchanged retry retains its UUID and payload, not an implicit retry", async () => {
    const f = fixture();
    f.fetch.mockRejectedValueOnce(new Error(rawDetail)).mockResolvedValueOnce(Response.json({ status: "replayed", choices: onboarding.choices }));
    await safeFailure(f.transport.save(onboarding), "unavailable"); expect(f.fetch).toHaveBeenCalledTimes(1);
    await expect(f.transport.save(onboarding)).resolves.toEqual({ status: "replayed", choices: onboarding.choices });
    expect(f.fetch.mock.calls.map(([, options]) => new Headers(options?.headers).get("idempotency-key"))).toEqual([key, key]);
    expect(f.fetch.mock.calls[0][1]?.body).toBe(f.fetch.mock.calls[1][1]?.body);
  });

  it.each([[401, "authentication"], [403, "refused"], [409, "stale"], [429, "unavailable"], [503, "unavailable"]] as const)("maps HTTP %s safely without reading the denial body", async (status, code) => {
    const f = fixture(); const response = Response.json({ message: rawDetail, credential: secret }, { status });
    const reader = vi.spyOn(response.body!, "getReader"); f.fetch.mockResolvedValue(response);
    await safeFailure(f.transport.save(onboarding), code); expect(reader).not.toHaveBeenCalled();
  });

  it.each([
    () => new Response(rawDetail, { headers: { "content-type": "text/html" } }),
    () => new Response("{}", { headers: { "content-type": "application/jsonp" } }),
    () => new Response("{", { headers: { "content-type": "application/json" } }),
    () => new Response(null, { status: 204 }),
    () => new Response(new Uint8Array([0xff]), { headers: { "content-type": "application/json" } }),
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(rawDetail)); } }), { headers: { "content-type": "application/json" } }),
  ])("fails closed on content, JSON, UTF-8 or body-read failures", async (response) => {
    const f = fixture(); f.fetch.mockResolvedValue(response()); await safeFailure(f.transport.snapshot(), "unavailable");
  });

  it("enforces the byte limit even with a lying Content-Length, and cancels the reader", async () => {
    const f = fixture();
    const response = new Response(JSON.stringify(snapshot()).padEnd(16_385, " "), { headers: { "content-type": "application/json", "content-length": "1" } });
    const actualReader = response.body!.getReader(); const cancel = vi.spyOn(actualReader, "cancel");
    vi.spyOn(response.body!, "getReader").mockReturnValue(actualReader);
    f.fetch.mockResolvedValue(response); await safeFailure(f.transport.snapshot(), "unavailable"); expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("allows a valid JSON response exactly at the 16,384-byte limit", async () => {
    const f = fixture(); f.fetch.mockResolvedValue(new Response(JSON.stringify(snapshot()).padEnd(16_384, " "), { headers: { "content-type": "application/json; charset=utf-8" } }));
    await expect(f.transport.snapshot()).resolves.toEqual(snapshot());
  });

  it.each([
    { status: "saved", choices: { ...onboarding.choices, uid: key } },
    { status: "saved", choices: onboarding.choices, requestId: key },
    { status: "saved", choices: onboarding.choices, recordedAt: rawDetail },
    { status: "accepted", choices: onboarding.choices },
    { status: "saved", choices: { ...onboarding.choices, marketingEmail: "false" } },
  ])("rejects unknown or malformed acknowledgement metadata", async (body) => {
    const f = fixture(); f.fetch.mockResolvedValue(Response.json(body)); await safeFailure(f.transport.save(onboarding), "unavailable");
  });

  it.each(["saved", "replayed"])("cannot treat old/current false marketing as confirmation of a requested true grant (%s)", async (status) => {
    const f = fixture(); f.fetch.mockResolvedValue(Response.json({ status, choices: onboarding.choices }));
    await safeFailure(f.transport.save({ ...preferences, choices: { marketingEmail: true } }), "stale");
  });

  it("cannot treat a replayed old grant as confirmation of withdrawal", async () => {
    const f = fixture(); f.fetch.mockResolvedValue(Response.json({ status: "replayed", choices: { ...onboarding.choices, marketingEmail: true } }));
    await safeFailure(f.transport.save(preferences), "stale");
  });

  it.each(["termsAccepted", "privacyAcknowledged"])("cannot confirm onboarding when current %s is false", async (field) => {
    const f = fixture(); f.fetch.mockResolvedValue(Response.json({ status: "replayed", choices: { ...onboarding.choices, [field]: false } }));
    await safeFailure(f.transport.save(onboarding), "stale");
  });
});
