import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  analyse: vi.fn(),
  getUser: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
vi.mock("@/lib/rewards/deal-assistant-gemini", () => ({
  analyzeDealWithGemini: mocks.analyse,
  DealAssistantUnavailableError: class DealAssistantUnavailableError extends Error {
    constructor(readonly code: string) { super("Deal analysis is currently unavailable."); }
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({ auth: { getUser: mocks.getUser } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ rpc: mocks.rateLimit }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import { analysePartnerDeal, type PartnerDealAssistantState } from "@/app/partners/portal/actions";

const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const initial: PartnerDealAssistantState = { status: "idle", code: "idle", message: "" };
const draft = {
  title: "Whole menu discount", description: "Save across the whole menu.", type: "discount" as const,
  discountPercent: 10, pointsBonus: null, cashbackPence: null, pointsCost: null,
  validFrom: "2026-09-23", validTo: "2026-10-22", maxRedemptions: 30,
  redemptionLimitPerMember: 1, voucherValidityMinutes: 10,
  terms: "Valid every day.", eligibleDays: ["monday" as const], warnings: [], confidence: 0.91,
};

function form(rawDeal = "10% off the whole menu every day for 30 people") {
  const data = new FormData();
  data.set("partnerId", partnerId);
  data.set("rawDeal", rawDeal);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_DEAL_ASSISTANT_ENABLED", "true");
  mocks.access.mockResolvedValue({
    state: "ready", hasMore: false,
    assignments: [{ id: partnerId, partner_id: partnerId, role: "owner", status: "active" }],
  });
  mocks.getUser.mockResolvedValue({ data: { user: { id: "business-user", is_anonymous: false } }, error: null });
  mocks.rateLimit.mockResolvedValue({ data: true, error: null });
  mocks.analyse.mockResolvedValue(draft);
});

afterEach(() => vi.unstubAllEnvs());

describe("partner Deal Assistant action boundary", () => {
  it("fails closed before access or AI when the feature is disabled", async () => {
    vi.stubEnv("REWARDS_DEAL_ASSISTANT_ENABLED", "false");
    expect(await analysePartnerDeal(initial, form())).toMatchObject({ status: "error", code: "disabled" });
    expect(mocks.access).not.toHaveBeenCalled();
    expect(mocks.analyse).not.toHaveBeenCalled();
  });

  it("refuses a business that is not actively assigned", async () => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [], hasMore: false });
    expect(await analysePartnerDeal(initial, form())).toMatchObject({ status: "error", code: "forbidden" });
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.analyse).not.toHaveBeenCalled();
  });

  it("rate limits before spending on Vertex", async () => {
    mocks.rateLimit.mockResolvedValue({ data: false, error: null });
    expect(await analysePartnerDeal(initial, form())).toMatchObject({ status: "error", code: "rate_limited" });
    expect(mocks.analyse).not.toHaveBeenCalled();
  });

  it("returns a review-only draft and a fresh save key", async () => {
    const result = await analysePartnerDeal(initial, form());
    expect(result).toMatchObject({ status: "success", code: "success", draft: { pointsCost: null } });
    expect(result.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.analyse).toHaveBeenCalledWith(expect.objectContaining({ rawDeal: expect.stringContaining("10% off") }));
  });
});
