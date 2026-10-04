// Mocked application boundary only; no live identity, API or Vertex calls.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), business: vi.fn(), analyse: vi.fn(), quota: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/rewards/web-admin-ops", () => ({ getAdminBusiness: mocks.business }));
vi.mock("@/lib/rewards/deal-assistant-rate-limit", () => ({ consumeDealAssistantQuota: mocks.quota }));
vi.mock("@/lib/rewards/deal-assistant-gemini", () => ({ analyzeDealWithGemini: mocks.analyse, DealAssistantUnavailableError: class extends Error { constructor(readonly code: string) { super("unavailable"); } } }));

import { analyseAdminDeal, type AdminDealAssistantState } from "@/app/admin/rewards/deal-assistant-actions";

const businessId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const initial: AdminDealAssistantState = { status: "idle", code: "idle", message: "" };
const draft = { title: "Agreed menu discount", description: null, type: "discount", discountPercent: 10, pointsCost: null, validFrom: null, validTo: null, warnings: ["Confirm the dates"], confidence: 0.8 };
function form(rawDeal = "10% off the full menu on Mondays.", id = businessId) {
  const data = new FormData(); data.set("partnerId", id); data.set("rawDeal", rawDeal); return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  vi.stubEnv("REWARDS_DEAL_ASSISTANT_ENABLED", "true");
  mocks.authorize.mockResolvedValue({ role: "super_admin" });
  mocks.credential.mockResolvedValue("server-bearer");
  mocks.business.mockResolvedValue({ state: "ok", data: { id: businessId, status: "active" } });
  mocks.quota.mockReturnValue(true);
  mocks.analyse.mockResolvedValue(draft);
});
afterEach(() => vi.unstubAllEnvs());

describe("admin AI deal analysis boundary", () => {
  it.each(["REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "REWARDS_DEAL_ASSISTANT_ENABLED"])("fails closed when %s is disabled", async (flag) => {
    vi.stubEnv(flag, "false");
    expect(await analyseAdminDeal(initial, form())).toMatchObject({ status: "error", code: "disabled" });
    expect(mocks.authorize).not.toHaveBeenCalled(); expect(mocks.analyse).not.toHaveBeenCalled();
  });
  it.each([["short", businessId], ["x".repeat(5001), businessId], ["A valid agreement here", "arbitrary-target"]])("rejects invalid inputs before authorization or provider spend", async (raw, id) => {
    expect(await analyseAdminDeal(initial, form(raw, id))).toMatchObject({ code: "invalid" });
    expect(mocks.authorize).not.toHaveBeenCalled(); expect(mocks.quota).not.toHaveBeenCalled();
  });
  it.each(["authorize", "credential"] as const)("requires %s before business access", async (key) => {
    mocks[key].mockRejectedValue(new Error("denied"));
    expect(await analyseAdminDeal(initial, form())).toMatchObject({ code: "forbidden" });
    expect(mocks.business).not.toHaveBeenCalled(); expect(mocks.analyse).not.toHaveBeenCalled();
  });
  it.each(["forbidden", "disabled", "unavailable"])("preserves business read failure %s without spending quota", async (state) => {
    mocks.business.mockResolvedValue({ state });
    expect(await analyseAdminDeal(initial, form())).toMatchObject({ code: state });
    expect(mocks.business).toHaveBeenCalledWith("server-bearer", businessId);
    expect(mocks.quota).not.toHaveBeenCalled(); expect(mocks.analyse).not.toHaveBeenCalled();
  });
  it.each(["suspended", "closed"])("refuses a %s business", async (status) => {
    mocks.business.mockResolvedValue({ state: "ok", data: { id: businessId, status } });
    expect(await analyseAdminDeal(initial, form())).toMatchObject({ code: "forbidden" });
    expect(mocks.analyse).not.toHaveBeenCalled();
  });
  it("rejects mismatched target details and ignores a forged previous success", async () => {
    mocks.business.mockResolvedValue({ state: "ok", data: { id: "another-business", status: "active" } });
    expect(await analyseAdminDeal({ ...initial, status: "success", draft: draft as never, businessId }, form())).toMatchObject({ code: "forbidden" });
    expect(mocks.quota).not.toHaveBeenCalled();
  });
  it("checks shared business quota before Vertex", async () => {
    mocks.quota.mockReturnValue(false);
    expect(await analyseAdminDeal(initial, form())).toMatchObject({ code: "rate_limited" });
    expect(mocks.quota).toHaveBeenCalledWith(businessId); expect(mocks.analyse).not.toHaveBeenCalled();
  });
  it("returns a review tied to its target and agreement with a fresh draft key", async () => {
    const first = await analyseAdminDeal(initial, form());
    const second = await analyseAdminDeal(initial, form());
    expect(first).toMatchObject({ status: "success", businessId, sourceText: "10% off the full menu on Mondays.", draft: { pointsCost: null } });
    expect(first.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/); expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
    expect(mocks.analyse).toHaveBeenCalledWith({ rawDeal: "10% off the full menu on Mondays.", analysisDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(JSON.stringify(first)).not.toContain("server-bearer");
  });
  it("discards previous drafts on provider failure and never exposes provider errors", async () => {
    mocks.analyse.mockRejectedValue(new Error("private provider error"));
    const result = await analyseAdminDeal({ ...initial, status: "success", draft: draft as never }, form());
    expect(result).toMatchObject({ code: "unavailable", status: "error" });
    expect(result.draft).toBeUndefined(); expect(result.message).not.toContain("private");
  });
});
