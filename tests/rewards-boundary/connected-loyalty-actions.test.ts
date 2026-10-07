import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ redeem: vi.fn(), save: vi.fn(), source: vi.fn(), revalidate: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/merchant-loyalty-transport", () => ({ redeemMerchantLoyaltyReward: mocks.redeem, savePartnerLoyaltyProgram: mocks.save, recordPartnerLoyaltySource: mocks.source,
  MerchantLoyaltyError: class extends Error { constructor(readonly code: string) { super("Synthetic failure"); } } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import { redeemLoyaltyReward } from "@/app/app/loyalty/actions";
import { saveLoyaltyProgram, recordLoyaltySource } from "@/app/partners/portal/loyalty/actions";
import { MerchantLoyaltyError } from "@/lib/rewards/merchant-loyalty-transport";
import { input, program, policy, form, redemption, redemptionId, sourceInput } from "./connected-loyalty-fixture";
const redeemForm = () => form({ ...input, staffReady: "yes" });
function saveForm() {
  const { sourcePolicy: _sourcePolicy, ...fields } = program; void _sourcePolicy;
  return form({ ...fields, reviewValidUntil: program.endsAt, limitsReviewed: "yes" });
}
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "true");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  mocks.redirect.mockImplementation((path: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { path }); }); });
afterEach(() => { vi.unstubAllEnvs(); });
describe("loyalty server actions", () => {
  it("requires explicit source decision intent, not client state, identity or verified-sale claims", async () => {
    const fields = { ...sourceInput, activityReviewed: "yes" };
    for (const field of ["activityReviewed", "state", "sourceEventId"]) {
      const f = form(fields); f.delete(field); expect(await recordLoyaltySource({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    }
    for (const field of ["memberId", "verifiedSale", "approved", "revision"]) {
      const f = form(fields); f.append(field, "true"); expect(await recordLoyaltySource({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    }
    const f = form(fields); f.append("state", "refunded"); expect(await recordLoyaltySource({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    expect(mocks.source).not.toHaveBeenCalled(); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("never updates source history on uncertain, refused or disabled actions", async () => {
    for (const code of ["unavailable", "forbidden", "conflict", "authentication"] as const) {
      mocks.source.mockRejectedValueOnce(new MerchantLoyaltyError(code));
      expect(await recordLoyaltySource({ status: "idle" }, form({ ...sourceInput, activityReviewed: "yes" }))).toMatchObject({ status: "failed" });
    }
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "false");
    expect(await recordLoyaltySource({ status: "idle" }, form({ ...sourceInput, activityReviewed: "yes" }))).toMatchObject({ status: "failed" });
    expect(mocks.source).toHaveBeenCalledTimes(4); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("reports only an acknowledged source decision, with no sale or reward claim", async () => {
    mocks.source.mockResolvedValue({ sourceEventId: sourceInput.sourceEventId, state: "valid", revision: 1 });
    expect(await recordLoyaltySource({ status: "idle" }, form({ ...sourceInput, activityReviewed: "yes" }))).toMatchObject({ status: "saved", message: expect.stringContaining("does not confirm a sale") });
    expect(mocks.source).toHaveBeenCalledWith(sourceInput); expect(mocks.revalidate).toHaveBeenCalledWith("/partners/portal/loyalty");
  });
  it("refuses off, duplicate, unknown ownership/approval and missing staff-ready fields", async () => {
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "false");
    expect(await redeemLoyaltyReward({ status: "idle" }, redeemForm())).toMatchObject({ status: "failed" });
    expect(await saveLoyaltyProgram({ status: "idle" }, saveForm())).toMatchObject({ status: "failed" });
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "true");
    for (const name of ["memberId", "approved", "quoteToken"]) {
      const f = redeemForm(); f.append(name, "injected"); expect(await redeemLoyaltyReward({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    }
    const f = redeemForm(); f.append("version", "2"); expect(await redeemLoyaltyReward({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    const missing = redeemForm(); missing.delete("staffReady"); expect(await redeemLoyaltyReward({ status: "idle" }, missing)).toMatchObject({ status: "failed" });
    expect(mocks.redeem).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("opens existing Club confirmation only after durable issued response", async () => {
    mocks.redeem.mockResolvedValue(redemption());
    await expect(redeemLoyaltyReward({ status: "idle" }, redeemForm())).rejects.toMatchObject({ path: `/app/local-offers/${redemptionId}` });
    expect(mocks.redeem).toHaveBeenCalledWith(input); expect(mocks.revalidate).toHaveBeenCalledWith("/app/loyalty");
  });
  it.each(["unavailable", "rent_unverified", "forbidden", "conflict"] as const)("never confirms, redirects or updates progress on %s", async code => {
    mocks.redeem.mockRejectedValue(new MerchantLoyaltyError(code));
    const state = await redeemLoyaltyReward({ status: "idle" }, redeemForm());
    expect(state).toMatchObject({ status: "failed", retryable: code === "unavailable" });
    expect(mocks.redirect).not.toHaveBeenCalled(); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("reauthenticates at the exact loyalty destination without confirming an award", async () => {
    mocks.redeem.mockRejectedValue(new MerchantLoyaltyError("authentication"));
    await expect(redeemLoyaltyReward({ status: "idle" }, redeemForm())).rejects.toMatchObject({ path: "/auth/signin?reauth=1&next=%2Fapp%2Floyalty" });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each([undefined, "false", "1"])("refuses activation while the required Club confirmation surface is off (%s)", async flag => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    expect(await redeemLoyaltyReward({ status: "idle" }, redeemForm())).toMatchObject({ status: "failed", message: expect.stringContaining("not open yet") });
    expect(mocks.redeem).not.toHaveBeenCalled(); expect(mocks.redirect).not.toHaveBeenCalled();
  });
  it("preserves exact entitlement on explicit uncertain retry", async () => {
    mocks.redeem.mockRejectedValueOnce(new MerchantLoyaltyError("unavailable")).mockResolvedValueOnce(redemption());
    const state = await redeemLoyaltyReward({ status: "idle" }, redeemForm());
    await expect(redeemLoyaltyReward(state, redeemForm())).rejects.toMatchObject({ path: `/app/local-offers/${redemptionId}` });
    expect(mocks.redeem.mock.calls).toEqual([[input], [input]]);
  });
  it("requires reviewed limits and never invents commercial fields or client approval", async () => {
    for (const field of ["limitsReviewed", "threshold", "reviewValidUntil", "rewardOfferTermsDigest"]) {
      const f = saveForm(); f.delete(field); expect(await saveLoyaltyProgram({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    }
    const f = saveForm(); f.set("approved", "true"); expect(await saveLoyaltyProgram({ status: "idle" }, f)).toMatchObject({ status: "failed" });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("records a merchant review without claiming publication or rewriting enrolled terms", async () => {
    mocks.save.mockResolvedValue(policy);
    const state = await saveLoyaltyProgram({ status: "idle" }, saveForm());
    expect(state).toMatchObject({ status: "saved", message: expect.stringContaining("Publication requires current Super Admin approval") });
    expect(mocks.save).toHaveBeenCalledWith({ program, reviewValidUntil: program.endsAt }); expect(mocks.redirect).not.toHaveBeenCalled();
  });
  it("refuses same-version changed terms and unknown save outcomes honestly", async () => {
    mocks.save.mockRejectedValueOnce(new MerchantLoyaltyError("conflict")).mockRejectedValueOnce(new MerchantLoyaltyError("unavailable"));
    expect(await saveLoyaltyProgram({ status: "idle" }, saveForm())).toMatchObject({ status: "failed", message: expect.stringContaining("frozen terms") });
    expect(await saveLoyaltyProgram({ status: "idle" }, saveForm())).toMatchObject({ status: "failed", message: expect.stringContaining("could not be confirmed") });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
