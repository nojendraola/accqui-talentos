import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

const mocks = vi.hoisted(() => ({
  businesses: vi.fn(() => React.createElement("div", null, "business editor")),
  audit: vi.fn(() => React.createElement("div", null, "audit trail")),
  economics: vi.fn(() => React.createElement("div", null, "earning rules")),
  invitations: vi.fn(() => React.createElement("div", null, "invitations")),
  access: vi.fn(() => React.createElement("div", null, "access status")),
}));

vi.mock("@/components/rewards/AdminBusinessOperations", () => ({
  AdminBusinessOperations: mocks.businesses,
  AdminAuditTrail: mocks.audit,
}));
vi.mock("@/components/rewards/RentEarningRulesAdmin", () => ({ RentEarningRulesAdmin: mocks.economics }));
vi.mock("@/components/rewards/PartnerInvitationAdmin", () => ({ PartnerInvitationAdmin: mocks.invitations }));
vi.mock("@/components/rewards/PartnerAccessStatus", () => ({ AdminPartnerAccessStatus: mocks.access }));

import RewardsAdminPage from "@/app/admin/rewards/[[...section]]/page";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Super Admin operations kill switch", () => {
  it("is default-off and enables only for exact true", () => {
    expect(isSuperAdminOperationsEnabled({})).toBe(false);
    expect(isSuperAdminOperationsEnabled({ REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "TRUE" })).toBe(false);
    expect(isSuperAdminOperationsEnabled({ REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "1" })).toBe(false);
    expect(isSuperAdminOperationsEnabled({ REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true" })).toBe(true);
  });

  it("does not load the editor or downstream readers while disabled", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    const html = renderToStaticMarkup(await RewardsAdminPage({
      params: Promise.resolve({ section: ["partners"] }),
      searchParams: Promise.resolve({}),
    }));
    expect(html).toContain("Super Admin operations are switched off");
    expect(mocks.businesses).not.toHaveBeenCalled();
    expect(mocks.invitations).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.economics).not.toHaveBeenCalled();
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it("loads the existing editor when explicitly enabled", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
    const html = renderToStaticMarkup(await RewardsAdminPage({
      params: Promise.resolve({ section: ["partners"] }),
      searchParams: Promise.resolve({}),
    }));
    expect(html).toContain("business editor");
    expect(mocks.businesses).toHaveBeenCalledOnce();
    expect(mocks.invitations).toHaveBeenCalledOnce();
  });
});
