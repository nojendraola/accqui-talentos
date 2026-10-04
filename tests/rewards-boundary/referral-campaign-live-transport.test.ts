import { afterEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), headers: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: runtime.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: runtime.credential }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: runtime.fetch }));
vi.mock("next/headers", () => ({ headers: runtime.headers }));
import { createReferralCampaignTransport, referralCampaignsEnabled, referralCampaignTransport } from "@/lib/rewards/referral-campaign-transport";
import { createReferralCampaignVersion, pauseReferralCampaignEnrollment } from "@/app/admin/rewards/referral-rules/campaign-actions";
import { campaign, environment, pauseInput, progress, requestId, versionInput } from "./referral-campaign-live-fixture";
const actor = { userId: "synthetic-staff", email: "synthetic@example.test", role: "super_admin" as const };
function fixture() {
  const env: Record<string, string | undefined> = { ...environment };
  const dependencies = { environment: () => env, authorize: vi.fn(async () => actor), credential: vi.fn(async () => "synthetic-current-session"), actionOrigin: vi.fn(async () => {}),
    fetch: vi.fn<typeof fetch>(async url => String(url).endsWith("/versions") ? Response.json(campaign, { status: 201 })
      : String(url).endsWith("/pause") ? Response.json({ ...campaign, enrollmentPaused: true })
      : String(url).endsWith("campaign-progress") ? Response.json(progress) : Response.json({ campaigns: [campaign] })) };
  return { env, dependencies, transport: createReferralCampaignTransport(dependencies) };
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.useRealTimers(); });
describe("saved campaign transport, mocked HTTP/authority only", () => {
  it("uses exact admin and own-member endpoints with independently fresh identity", async () => {
    const f = fixture(); expect(await f.transport.list()).toEqual({ campaigns: [campaign] });
    expect(await f.transport.createVersion(versionInput, requestId, true)).toEqual(campaign);
    expect(await f.transport.pause(pauseInput, requestId, true)).toEqual({ ...campaign, enrollmentPaused: true });
    expect(await f.transport.progress()).toEqual(progress);
    expect(f.dependencies.authorize).toHaveBeenCalledTimes(3); expect(f.dependencies.credential).toHaveBeenCalledTimes(4);
    expect(f.dependencies.actionOrigin).toHaveBeenCalledTimes(2);
    expect(f.dependencies.fetch.mock.calls.map(([url]) => url)).toEqual(["/v1/web/admin/ops/referral-campaigns", "/v1/web/admin/ops/referral-campaigns/versions",
      "/v1/web/admin/ops/referral-campaigns/pause", "/v1/web/referrals/campaign-progress"].map(path => `${environment.REWARDS_API_BASE_URL}${path}`));
    for (const [, init] of f.dependencies.fetch.mock.calls) expect(init).toMatchObject({ cache: "no-store", redirect: "error", credentials: "omit" });
    expect(JSON.parse(String(f.dependencies.fetch.mock.calls[1]![1]?.body))).toEqual(versionInput);
    expect(new Headers(f.dependencies.fetch.mock.calls[1]![1]?.headers).get("x-request-id")).toBe(requestId);
    expect(f.dependencies.fetch.mock.calls[3]![1]?.body).toBeUndefined();
  });
  it("member progress does not require or exercise Super Admin", async () => {
    const f = fixture(); f.env.REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED = "false"; f.dependencies.authorize.mockRejectedValue(new Error("not staff"));
    await f.transport.progress(); expect(f.dependencies.authorize).not.toHaveBeenCalled();
    await expect(f.transport.list()).rejects.toMatchObject({ code: "forbidden", attempted: false });
  });
  it.each(Object.keys(environment).filter(key => key !== "REWARDS_API_BASE_URL" && key !== "REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED"))("exact %s gate required", async key => {
    const f = fixture(); f.env[key] = "TRUE"; expect(referralCampaignsEnabled(f.env)).toBe(false);
    await expect(f.transport.progress()).rejects.toMatchObject({ code: "disabled", attempted: false });
    expect(f.dependencies.credential).not.toHaveBeenCalled(); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([false, "true", undefined])("literal confirmation required %s", async confirm => {
    const f = fixture(); await expect(f.transport.createVersion(versionInput, requestId, confirm)).rejects.toMatchObject({ code: "invalid" });
    await expect(f.transport.pause(pauseInput, requestId, confirm)).rejects.toMatchObject({ code: "invalid" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("forged fields and invalid request IDs never leave the server", async () => {
    const f = fixture(); await expect(f.transport.createVersion({ ...versionInput, rules: campaign.terms.rules }, requestId, true)).rejects.toMatchObject({ code: "invalid" });
    await expect(f.transport.pause({ ...pauseInput, actor: "forged" }, requestId, true)).rejects.toMatchObject({ code: "invalid" });
    await expect(f.transport.pause(pauseInput, "bad", true)).rejects.toMatchObject({ code: "invalid" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("auth and origin are fresh and gates rechecked after credential acquisition", async () => {
    const f = fixture(); f.dependencies.actionOrigin.mockRejectedValue(new Error("cross-site"));
    await expect(f.transport.pause(pauseInput, requestId, true)).rejects.toMatchObject({ code: "origin", attempted: false });
    expect(f.dependencies.credential).not.toHaveBeenCalled();
    f.dependencies.credential.mockImplementation(async () => { f.env.REWARDS_REFERRAL_CAMPAIGNS_ENABLED = "false"; return "synthetic"; });
    await expect(f.transport.progress()).rejects.toMatchObject({ code: "disabled", attempted: false }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([() => Response.json({ ...campaign, terms: { ...campaign.terms, completionClosesAt: "2028-03-03T00:00:00.000Z" } }, { status: 201 }),
    () => Response.json({ ...campaign, extraPrivateIdentity: "private" }, { status: 201 }), () => Response.json(campaign),
    () => new Response("private credential", { status: 409 }), () => new Response(" ".repeat(4097), { status: 201, headers: { "content-type": "application/json" } })])("rejects hostile/mismatched campaign acknowledgement", async response => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValue(response());
    await expect(f.transport.createVersion(versionInput, requestId, true)).rejects.toMatchObject({ attempted: true, message: "Referral campaign request could not be confirmed." });
  });
  it("unchanged explicit retry preserves ID and bytes, never automatically retries", async () => {
    const f = fixture(); f.dependencies.fetch.mockRejectedValueOnce(new Error("private network"));
    await expect(f.transport.createVersion(versionInput, requestId, true)).rejects.toMatchObject({ attempted: true }); await f.transport.createVersion(versionInput, requestId, true);
    expect(f.dependencies.fetch).toHaveBeenCalledTimes(2);
    expect(f.dependencies.fetch.mock.calls[0]![1]?.body).toBe(f.dependencies.fetch.mock.calls[1]![1]?.body);
  });
  it("reconciles unchanged create replay after the saved campaign is paused", async () => {
    const f = fixture(), paused = { ...campaign, enrollmentPaused: true };
    f.dependencies.fetch.mockRejectedValueOnce(new Error("lost creation receipt"))
      .mockResolvedValueOnce(Response.json(paused, { status: 201 }));
    await expect(f.transport.createVersion(versionInput, requestId, true)).rejects.toMatchObject({ attempted: true });
    expect(await f.transport.createVersion(versionInput, requestId, true)).toEqual(paused);
    expect(f.dependencies.fetch).toHaveBeenCalledTimes(2);
    expect(f.dependencies.fetch.mock.calls[0]![1]?.body).toBe(f.dependencies.fetch.mock.calls[1]![1]?.body);
    for (const [, init] of f.dependencies.fetch.mock.calls) expect(new Headers(init?.headers).get("x-request-id")).toBe(requestId);
  });
  it.each([
    { campaignId: "00000000-0000-4000-8000-000000000099" }, { ruleVersion: 3 },
    { startsAt: "2028-02-28T09:00:00.000Z" }, { signupClosesAt: "2028-02-29T09:00:00.000Z" },
    { completionClosesAt: "2028-03-03T00:00:00.000Z" },
  ])("paused create projection still rejects mismatched immutable terms %j", patch => {
    const f = fixture();
    f.dependencies.fetch.mockResolvedValue(Response.json({ ...campaign, enrollmentPaused: true, terms: { ...campaign.terms, ...patch } }, { status: 201 }));
    return expect(f.transport.createVersion(versionInput, requestId, true)).rejects.toMatchObject({ code: "unavailable", attempted: true });
  });
  it.each([101, 200, 201])("campaign list transport enforces the API bound at %i maximum-width records", async length => {
    const max = 2147483647, f = fixture(), campaigns = Array.from({ length }, (_, i) => ({
      terms: { campaignId: "ffffffff-ffff-8fff-bfff-ffffffffffff", campaignVersion: max - i, ruleVersion: max,
        startsAt: "9999-01-01T00:00:00.000Z", signupClosesAt: "9999-01-02T00:00:00.000Z", completionClosesAt: "9999-01-03T00:00:00.000Z",
        rules: { enabled: true, sourcePoints: 1073741823, referredPoints: 1073741824, monthlyAwardCap: max, monthlyPointsCap: max,
          fundingCeilingPoints: "9223372036854775807", campaignFundId: "ffffffff-ffff-8fff-bfff-ffffffffffff" } },
      enrollmentPaused: false, createdAt: "9998-12-31T23:59:59.999Z",
    }));
    const body = JSON.stringify({ campaigns }, null, 2);
    if (length === 200) {
      // Both 10-digit point fields fit the pair limit; all other numbers,
      // UUIDs and instants occupy their largest legal representation.
      expect(Buffer.byteLength(JSON.stringify(campaigns[0]))).toBe(550);
      expect(Buffer.byteLength(JSON.stringify({ campaigns }))).toBe(110215);
      expect(Buffer.byteLength(body)).toBe(151023);
      expect(Buffer.byteLength(body)).toBeGreaterThan(131072);
    }
    f.dependencies.fetch.mockResolvedValue(new Response(body, { headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) } }));
    if (length <= 200) expect(await f.transport.list()).toEqual({ campaigns });
    else await expect(f.transport.list()).rejects.toMatchObject({ code: "unavailable" });
  });
  it.each(["declared", "streamed"])("campaign list rejects %s overflow above 256 KiB", async mode => {
    const f = fixture(), limit = 262144, body = JSON.stringify({ campaigns: [campaign] });
    f.dependencies.fetch.mockResolvedValue(new Response(mode === "streamed" ? body.padEnd(limit + 1, " ") : body,
      { headers: { "content-type": "application/json", ...(mode === "declared" ? { "content-length": String(limit + 1) } : {}) } }));
    await expect(f.transport.list()).rejects.toMatchObject({ code: "unavailable" });
  });
  it("pause acknowledgement must name the exact saved version and paused state", async () => {
    const f = fixture();
    for (const item of [campaign, { ...campaign, enrollmentPaused: true, terms: { ...campaign.terms, campaignVersion: 2 } }]) {
      f.dependencies.fetch.mockResolvedValue(Response.json(item));
      await expect(f.transport.pause(pauseInput, requestId, true)).rejects.toMatchObject({ code: "unavailable", attempted: true });
    }
  });
  it.each(["http://localhost:3200", "https://api.example.test/", "https://user:pass@api.example.test", "https://api.example.test:4443", "https://api.example.test?secret=synthetic"])("refuses unapproved credential destination %s", async url => {
    const f = fixture(); f.env.REWARDS_API_BASE_URL = url;
    await expect(f.transport.progress()).rejects.toMatchObject({ code: "unavailable", attempted: false }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("progress projection cannot leak another member or claim an award", async () => {
    const f = fixture();
    for (const patch of [{ referredMemberId: "private" }, { email: "private@example.test" }, { awardPermitted: true }, { mode: "awarded" }]) {
      f.dependencies.fetch.mockResolvedValue(Response.json({ enrollment: { ...progress.enrollment, ...patch } }));
      await expect(f.transport.progress()).rejects.toMatchObject({ code: "unavailable" });
    }
  });
  it.each(["auth", "body"])("whole %s operation has a bounded deadline", async mode => {
    vi.useFakeTimers(); const f = fixture();
    if (mode === "auth") f.dependencies.authorize.mockImplementation(() => new Promise(() => {}));
    else f.dependencies.fetch.mockResolvedValue(new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    const result = expect(f.transport.list()).rejects.toMatchObject({ code: "unavailable" }); await vi.advanceTimersByTimeAsync(10001); await result;
  });
  it("exported server actions save only checked responses and lock uncertain writes", async () => {
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    runtime.authorize.mockResolvedValue(actor); runtime.credential.mockResolvedValue("synthetic-current-session");
    runtime.headers.mockResolvedValue(new Headers({ origin: "https://rewards.example.test", host: "rewards.example.test", "sec-fetch-site": "same-origin" }));
    runtime.fetch.mockResolvedValue(Response.json(campaign, { status: 201 }));
    const saved = await createReferralCampaignVersion(versionInput, requestId, true);
    expect(saved).toMatchObject({ status: "saved", campaign }); expect(saved.message).toContain("No funding or points award");
    runtime.fetch.mockRejectedValue(new Error("private credential"));
    expect(await pauseReferralCampaignEnrollment(pauseInput, requestId, true)).toMatchObject({ status: "error", locked: true });
    expect(JSON.stringify(saved)).not.toContain("synthetic-current-session");
  });
  it.each<Record<string, string>>([{ host: "rewards.example.test" }, { origin: "https://other.example.test", host: "rewards.example.test" },
    { origin: "https://rewards.example.test", host: "rewards.example.test", "sec-fetch-site": "cross-site" },
    { origin: "https://rewards.example.test/path", host: "rewards.example.test" },
    { origin: "https://rewards.example.test", host: "rewards.example.test", "x-forwarded-proto": "http" }])("runtime origin check blocks %j", async incoming => {
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    runtime.authorize.mockResolvedValue(actor); runtime.headers.mockResolvedValue(new Headers(incoming));
    await expect(referralCampaignTransport.pause(pauseInput, requestId, true)).rejects.toMatchObject({ code: "origin", attempted: false });
    expect(runtime.credential).not.toHaveBeenCalled(); expect(runtime.fetch).not.toHaveBeenCalled();
  });
});
