import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), server: vi.fn(), current: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.server }));
vi.mock("@/lib/rewards/web-admin-ops", () => ({ getCurrentRentEarningRule: mocks.current }));
vi.mock("@/components/rewards/RentEarningRuleForm", () => ({
  RentEarningRuleForm: (props: { pointsPerPound: number; monthlyMaxPoints: number }) =>
    React.createElement("div", { "data-testid": "earning-rule-form" }, `${props.pointsPerPound}:${props.monthlyMaxPoints}`),
}));

import { RentEarningRulesAdmin } from "@/components/rewards/RentEarningRulesAdmin";

const actorId = "00000000-0000-4000-8000-000000000010";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ userId: actorId, email: "founder@example.test", role: "super_admin" });
  mocks.credential.mockResolvedValue("live-session");
  mocks.server.mockResolvedValue({ auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: "live-session", user: { id: actorId } } } })) } });
  mocks.current.mockResolvedValue({ state: "ok", data: { version: 3, pointsPerPound: 2, monthlyMaxPoints: 1800, effectiveAt: "2026-09-23T01:00:00.000Z", createdAt: "2026-09-23T01:00:00.000Z" } });
});

describe("rent earning-rule super-admin UI", () => {
  it("shows the current version, governed inputs and future-awards warning", async () => {
    const html = renderToStaticMarkup(await RentEarningRulesAdmin());
    expect(html).toContain("Active version 3");
    expect(html).toContain("2 points / £1");
    expect(html).toContain("1,800 points");
    expect(html).toContain("Current service parameters");
    expect(html).toContain("2 points per £1");
    expect(html).not.toContain("instantly spendable");
    expect(html).toContain("Future awards only");
    expect(html).toContain("2:1800");
    expect(mocks.current).toHaveBeenCalledWith("live-session");
  });

  it("does not read or render the rule for a non-super-admin", async () => {
    mocks.authorize.mockRejectedValue(new Error("forbidden"));
    const html = renderToStaticMarkup(await RentEarningRulesAdmin());
    expect(html).toContain("available only to the Accqui super admin");
    expect(html).not.toContain("Rent points earning rule");
    expect(mocks.current).not.toHaveBeenCalled();
  });
});
