import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ claim: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/rewards/referral-attribution", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rewards/referral-attribution")>(),
  claimReferralAttribution: mocks.claim,
}));
import { ReferralAttributionError } from "@/lib/rewards/referral-attribution";
import { claimReferral } from "@/app/app/referrals/actions";

const code = `ref_${"A".repeat(43)}`;
const key = "22eaa74d-d73b-4fcd-98e8-b74e52b5d815";
const idle = { status: "idle", message: "" } as const;
function form(): FormData {
  const result = new FormData(); result.set("code", code); result.set("idempotencyKey", key); return result;
}
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "true"); });
afterEach(() => vi.unstubAllEnvs());

describe("explicit referral claim Server Action", () => {
  it("fails closed when disabled even if directly invoked", async () => {
    vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "TRUE");
    expect(await claimReferral(idle, form())).toMatchObject({ status: "failed" });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each(["identity", "duplicate", "invalid-code", "invalid-key"])("refuses tampered form fields: %s", async (kind) => {
    const data = form();
    if (kind === "identity") data.set("memberId", key);
    if (kind === "duplicate") data.append("code", code);
    if (kind === "invalid-code") data.set("code", "short");
    if (kind === "invalid-key") data.set("idempotencyKey", "bad");
    expect(await claimReferral(idle, data)).toMatchObject({ status: "failed" });
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it.each(["attributed", "already_attributed"] as const)("returns a plain no-reward %s result", async (status) => {
    mocks.claim.mockResolvedValue({ status });
    const state = await claimReferral({ status: "failed", message: "ignored-client-state" }, form());
    expect(state.status).toBe(status);
    expect(mocks.claim).toHaveBeenCalledWith({ code, idempotencyKey: key });
    expect(state.message).not.toContain("ignored-client-state");
    expect(state).not.toHaveProperty("points");
    expect(mocks.revalidate).toHaveBeenCalledExactlyOnceWith("/app/referrals");
  });
  it("preserves the accepted claim if refreshing its view fails", async () => {
    mocks.claim.mockResolvedValue({ status: "attributed" });
    mocks.revalidate.mockImplementation(() => { throw new Error("private cache detail"); });
    const state = await claimReferral(idle, form());
    expect(state.status).toBe("attributed");
    expect(JSON.stringify(state)).not.toContain("private cache detail");
  });
  it("offers reauthentication without dropping the validated code", async () => {
    mocks.claim.mockRejectedValue(new ReferralAttributionError("unauthenticated"));
    const result = await claimReferral(idle, form());
    const href = new URL(result.signInHref!, "https://rewards.example.test");
    expect(href.searchParams.get("next")).toBe(`/app/referrals?ref=${code}`);
    expect(href.searchParams.get("reauth")).toBe("1");
  });
  it("uses the same UUID for the user's explicit retry after an uncertain write", async () => {
    mocks.claim.mockRejectedValueOnce(new ReferralAttributionError("unavailable")).mockResolvedValueOnce({ status: "already_attributed" });
    const first = await claimReferral(idle, form());
    expect(first).toMatchObject({ status: "failed" });
    expect((await claimReferral(first, form())).status).toBe("already_attributed");
    expect(mocks.claim.mock.calls.map(([input]) => input.idempotencyKey)).toEqual([key, key]);
  });
  it.each(["refused", "rate_limited", "disabled", "invalid_input"] as const)("returns sanitized failure copy for %s", async (reason) => {
    mocks.claim.mockRejectedValue(new ReferralAttributionError(reason));
    expect(await claimReferral(idle, form())).toMatchObject({ status: "failed" });
  });
  it("does not expose raw exceptions or PII", async () => {
    mocks.claim.mockRejectedValue(new Error("synthetic@example.test / internal-private-detail"));
    const result = await claimReferral(idle, form());
    expect(JSON.stringify(result)).not.toMatch(/synthetic@|internal-private-detail/);
  });
});
