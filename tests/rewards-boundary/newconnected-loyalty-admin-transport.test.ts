import { afterEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ identity: vi.fn(), authorize: vi.fn(), credential: vi.fn(), headers: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: runtime.identity }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: runtime.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: runtime.credential }));
vi.mock("next/headers", () => ({ headers: runtime.headers }));
import { adminLoyaltyEnabled, adminLoyaltyPin, adminLoyaltyPolicySchema, adminLoyaltyProgramDigest, adminLoyaltyTransport, createAdminLoyaltyTransport } from "@/lib/rewards/admin-loyalty";
import { createRewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { actor, environment, fixture, id, identity, item, now, program } from "./newconnected-loyalty-admin-test-data";
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });
describe("connected SuperAdmin loyalty, synthetic authority/private HTTP only", () => {
  it("reads exact reviewed programs with canonical API-compatible digests and private/no-store session transport", async () => {
    const f = fixture(); expect(await f.transport.list()).toEqual({ items: [item] });
    expect(adminLoyaltyProgramDigest({ ...program, sourcePolicy: { ...program.sourcePolicy } })).toBe(item.termsDigest);
    expect(f.dependencies.fetch).toHaveBeenCalledWith(`${environment.REWARDS_API_BASE_URL}/v1/web/admin/ops/loyalty`, expect.objectContaining({
      method: "GET", credentials: "omit", redirect: "error", cache: "no-store", headers: expect.objectContaining({ authorization: "Bearer synthetic-browser-session" }),
    }));
  });
  it.each(["REWARDS_MERCHANT_LOYALTY_ENABLED", "REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "REWARDS_PRIVATE_API_TRANSPORT_ENABLED",
    "ACCQUI_BROWSER_IDENTITY_MODE", "ACCQUI_PRODUCT_SURFACE", "NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE"])("exact gate %s denies reads and writes without auth or dispatch", async key => {
    const f = fixture(); f.env[key] = "TRUE";
    expect(adminLoyaltyEnabled(f.env)).toBe(false); expect(adminLoyaltyEnabled({})).toBe(false);
    await expect(f.transport.list()).rejects.toMatchObject({ code: "disabled", attempted: false });
    await expect(f.transport.mutate("publish", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ code: "disabled", attempted: false });
    expect(f.dependencies.authorize).not.toHaveBeenCalled(); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each(["reviews", "publish", "revoke"])("%s refuses revoked current SQL grant before any dispatch", async op => {
    const f = fixture(); f.dependencies.authorize.mockRejectedValue(new Error("private-grant-data"));
    await expect(f.transport.mutate(op, adminLoyaltyPin(item), { confirm: true, validUntil: "2026-10-07T12:00:00.000Z" })).rejects.toMatchObject({ code: "forbidden", attempted: false });
    expect(f.dependencies.fetch).not.toHaveBeenCalled(); expect(f.dependencies.credential).not.toHaveBeenCalled();
  });
  it("refuses a current identity belonging to a different authorized account", async () => {
    const f = fixture(); f.dependencies.authorize.mockResolvedValue({ ...actor, userId: "different-account" });
    await expect(f.transport.list()).rejects.toMatchObject({ code: "forbidden" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("refuses legacy/failed identities and rechecks gates after credential resolution", async () => {
    for (const value of [{ ok: false, reason: "signed-out" }, { ok: true, identity: { ...identity.identity, assurance: "supabase" } }]) {
      const f = fixture(); f.dependencies.identity.mockResolvedValue(value as typeof identity);
      await expect(f.transport.list()).rejects.toMatchObject({ code: "forbidden" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
    }
    const f = fixture(); f.dependencies.credential.mockImplementation(async () => { delete f.env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED; return "synthetic"; });
    await expect(f.transport.list()).rejects.toMatchObject({ code: "disabled" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each(["reviews", "publish", "revoke"])("%s re-reads exact pins, checks fresh authority again, sends only API fields and confirms its acknowledgement", async op => {
    const f = fixture(), before = { ...item, published: op === "revoke" };
    const after = { ...before, published: op === "publish" ? true : op === "revoke" ? false : before.published,
      ...(op === "reviews" ? { superAdminReview: { id: id(7), reviewedAt: new Date(now).toISOString(), validUntil: "2026-10-07T12:00:00.000Z" } } : {}) };
    f.dependencies.fetch.mockResolvedValueOnce(Response.json({ items: [before] })).mockResolvedValueOnce(Response.json({ item: after }));
    expect(await f.transport.mutate(op, adminLoyaltyPin(before), { confirm: true, ...(op === "reviews" ? { validUntil: after.superAdminReview!.validUntil } : {}) })).toEqual(after);
    expect(f.dependencies.authorize).toHaveBeenCalledTimes(3); expect(f.dependencies.identity).toHaveBeenCalledTimes(3);
    const call = f.dependencies.fetch.mock.calls[1]!;
    expect(call[0]).toBe(`${environment.REWARDS_API_BASE_URL}/v1/web/admin/ops/loyalty/${op}`);
    expect(JSON.parse(String(call[1]!.body))).toEqual({ programId: item.program.programId, version: 1, termsDigest: item.termsDigest,
      ...(op === "reviews" ? { validUntil: after.superAdminReview!.validUntil } : {}) });
    expect(new Headers(call[1]!.headers).has("x-serverless-authorization")).toBe(false);
  });
  it("a grant revoked between fresh read and POST prevents publication", async () => {
    const f = fixture(); f.dependencies.authorize.mockResolvedValueOnce(actor).mockResolvedValueOnce(actor).mockRejectedValueOnce(new Error("revoked"));
    await expect(f.transport.mutate("publish", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ code: "forbidden", attempted: false });
    expect(f.dependencies.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([{ partnerId: id(9) }, { version: 2 }, { termsDigest: "b".repeat(64) }, { merchantReviewId: id(9) },
    { superAdminReviewId: id(9) }, { published: true }])("pin drift %j cannot write", async patch => {
    const f = fixture(); await expect(f.transport.mutate("publish", { ...adminLoyaltyPin(item), ...patch }, { confirm: true })).rejects.toMatchObject({ code: "conflict", attempted: false });
    expect(f.dependencies.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([{}, { confirm: "true" }, { confirm: true, approved: true }, { confirm: true, validUntil: "2026-10-07T12:00:00Z" },
    { confirm: true, validUntil: "2026-10-06T12:00:00.000Z" }, { confirm: true, validUntil: "2026-02-30T12:00:00.000Z" }])("review accepts explicit bounded future canonical expiry only %j", async input => {
    const f = fixture(); await expect(f.transport.mutate("reviews", adminLoyaltyPin(item), input)).rejects.toMatchObject({ code: "invalid", attempted: false });
    expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("publish requires in-window program and both recorded reviews; revoke requires publication", async () => {
    for (const current of [{ ...item, superAdminReview: null }, { ...item, merchantReview: { ...item.merchantReview, validUntil: new Date(now).toISOString() } },
      { ...item, published: true }]) {
      const f = fixture(); f.dependencies.fetch.mockResolvedValue(Response.json({ items: [current] }));
      await expect(f.transport.mutate("publish", adminLoyaltyPin(current), { confirm: true })).rejects.toMatchObject({ code: "conflict", attempted: false });
      expect(f.dependencies.fetch).toHaveBeenCalledTimes(1);
    }
    const f = fixture(); await expect(f.transport.mutate("revoke", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ code: "conflict" });
  });
  it.each([
    { ...item, extra: "PRIVATE" }, { ...item, merchantReview: null }, { ...item, termsDigest: "b".repeat(64) },
    { ...item, program: { ...program, approved: true } }, { ...item, program: { ...program, rewardOfferTermsDigest: "A".repeat(64) } },
    { ...item, program: { ...program, terms: "changed after review" } }, { ...item, superAdminReview: { ...item.superAdminReview, role: "superadmin" } },
  ])("strict response rejects extra, unknown or mismatched policy %j", async bad => {
    expect(adminLoyaltyPolicySchema.safeParse(bad).success).toBe(false);
    const f = fixture(); f.dependencies.fetch.mockResolvedValue(Response.json({ items: [bad] }));
    await expect(f.transport.list()).rejects.toMatchObject({ code: "unavailable" });
  });
  it("rejects duplicate program versions and malformed JSON/body limits", async () => {
    for (const response of [Response.json({ items: [item, item] }), Response.json({ items: [], hasMore: false }),
      new Response(" ".repeat(1_048_577), { headers: { "content-type": "application/json" } }),
      new Response(Uint8Array.from([255]), { headers: { "content-type": "application/json" } })]) {
      const f = fixture(); f.dependencies.fetch.mockResolvedValue(response);
      await expect(f.transport.list()).rejects.toMatchObject({ code: "unavailable", attempted: false });
    }
  });
  it.each(["business", "version", "programDigest", "offerDigest", "review", "publication"])("wrong %s acknowledgement is unknown, never optimistic success or auto retry", async kind => {
    const f = fixture(); let saved = { ...item, published: true };
    if (kind === "business" || kind === "version" || kind === "offerDigest") {
      const p = { ...program, ...(kind === "business" ? { partnerId: id(9) } : kind === "version" ? { version: 2 } : { rewardOfferTermsDigest: "b".repeat(64) }) };
      saved = { ...saved, program: p, termsDigest: adminLoyaltyProgramDigest(p) };
    }
    if (kind === "programDigest") saved = { ...saved, termsDigest: "b".repeat(64) };
    if (kind === "review") saved = { ...saved, superAdminReview: { ...item.superAdminReview!, id: id(9) } };
    if (kind === "publication") saved = { ...saved, published: false };
    f.dependencies.fetch.mockResolvedValueOnce(Response.json({ items: [item] })).mockResolvedValueOnce(Response.json({ item: saved }));
    await expect(f.transport.mutate("publish", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ code: "unavailable", attempted: true });
    expect(f.dependencies.fetch).toHaveBeenCalledTimes(2);
  });
  it("review acknowledgement must contain a new durable record with exactly the chosen expiry", async () => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValueOnce(Response.json({ items: [item] })).mockResolvedValueOnce(Response.json({ item }));
    await expect(f.transport.mutate("reviews", adminLoyaltyPin(item), { confirm: true, validUntil: "2026-10-07T12:00:00.000Z" })).rejects.toMatchObject({ code: "unavailable", attempted: true });
  });
  it.each([401, 403, 400, 404, 409, 503, 500])("HTTP %s never leaks the private body", async status => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValueOnce(Response.json({ items: [item] })).mockResolvedValueOnce(new Response("PRIVATE_TOKEN_OR_SQL", { status }));
    await expect(f.transport.mutate("publish", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ message: "The loyalty operation could not be confirmed.", attempted: true });
  });
  it.each(["https://api.example.test/", "http://localhost:9000", "https://u:p@api.example.test", "https://api.example.test:8443", "https://api.example.test?q=1"])("refuses malformed API origin %s", async url => {
    const f = fixture(); f.env.REWARDS_API_BASE_URL = url;
    await expect(f.transport.list()).rejects.toMatchObject({ code: "unavailable" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each(["auth", "body", "post"])("total ten-second budget bounds stalled %s and never retries", async where => {
    vi.useFakeTimers(); const f = fixture();
    if (where === "auth") f.dependencies.authorize.mockImplementation(() => new Promise(() => {}));
    if (where === "body") f.dependencies.fetch.mockResolvedValue(new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    if (where === "post") f.dependencies.fetch.mockResolvedValueOnce(Response.json({ items: [item] })).mockImplementationOnce(() => new Promise(() => {}));
    const checked = expect(f.transport.mutate("publish", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ code: "unavailable", attempted: where === "post" });
    await vi.advanceTimersByTimeAsync(10001); await checked;
    expect(f.dependencies.fetch.mock.calls.length).toBeLessThanOrEqual(where === "post" ? 2 : 1);
  });
  it("shared private transport keeps session Authorization separate from invoker OIDC", async () => {
    const f = fixture(), fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [item] }));
    const token = `synthetic.${Buffer.from(JSON.stringify({ aud: environment.REWARDS_PRIVATE_API_AUDIENCE, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url")}.signature`;
    const transport = createAdminLoyaltyTransport({ ...f.dependencies, fetch: createRewardsApiFetch({ environment: () => f.env, tokenProvider: async () => token, fetcher }) });
    await transport.list(); const sent = new Headers(fetcher.mock.calls[0]![1]!.headers);
    expect(sent.get("authorization")).toBe("Bearer synthetic-browser-session"); expect(sent.get("x-serverless-authorization")).toBe(`Bearer ${token}`);
  });
  it.each<Record<string, string>>([{ host: "rewards.example.test" }, { origin: "https://other.example.test", host: "rewards.example.test" },
    { origin: "https://rewards.example.test", host: "rewards.example.test", "sec-fetch-site": "cross-site" },
    { origin: "https://rewards.example.test", host: "rewards.example.test", "x-forwarded-proto": "http" }])("runtime origin rejects %j before API dispatch", async incoming => {
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    runtime.identity.mockResolvedValue(identity); runtime.authorize.mockResolvedValue(actor); runtime.credential.mockResolvedValue("synthetic-session"); runtime.headers.mockResolvedValue(new Headers(incoming));
    await expect(adminLoyaltyTransport.mutate("publish", adminLoyaltyPin(item), { confirm: true })).rejects.toMatchObject({ code: "origin", attempted: false });
  });
});
