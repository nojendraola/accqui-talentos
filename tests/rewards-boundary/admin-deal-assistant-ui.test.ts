// Static review-state rendering; browser interaction and live Vertex are not exercised.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminDealAssistantState } from "@/app/admin/rewards/deal-assistant-actions";

const mocks = vi.hoisted(() => ({ state: {} as AdminDealAssistantState, agreement: "", save: vi.fn(), analyse: vi.fn() }));
vi.mock("react", async (importOriginal) => {
  const original = await importOriginal<typeof import("react")>();
  return { ...original, useActionState: () => [mocks.state, mocks.analyse, false], useState: (initial: unknown) => [initial === "" ? mocks.agreement : initial, vi.fn()] };
});
vi.mock("@/app/admin/rewards/deal-assistant-actions", () => ({ analyseAdminDeal: mocks.analyse }));
vi.mock("@/app/admin/rewards/operations-actions", () => ({ saveAdminOffer: mocks.save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { AdminDealAssistant } from "@/components/rewards/AdminDealAssistant";

const businessId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const rawDeal = "10% off the full menu on Mondays.";
const draft = { title: "Monday discount", description: null, type: "discount" as const, discountPercent: 10, pointsBonus: null, cashbackPence: null, pointsCost: null, validFrom: null, validTo: null, maxRedemptions: null, redemptionLimitPerMember: null, voucherValidityMinutes: null, terms: "Full menu only", eligibleDays: ["monday" as const], warnings: ["Confirm the dates"], confidence: 0.8 };
const render = () => renderToStaticMarkup(React.createElement(AdminDealAssistant, { businessId, businessName: "Service Cafe" }));

beforeEach(() => {
  vi.clearAllMocks(); mocks.agreement = rawDeal;
  mocks.state = { status: "success", code: "success", message: "Ready", businessId, sourceText: rawDeal, draft, idempotencyKey: "00000000-0000-4000-8000-000000000001" };
});

describe("admin AI review form", () => {
  it("renders editable reviewed fields and submits only a new draft with its save key", () => {
    const html = render();
    expect(html).toContain("Create reviewed draft"); expect(html).toContain('name="status" value="draft"');
    expect(html).toContain('name="partnerId" value="' + businessId + '"');
    expect(html).toContain('name="idempotencyKey" value="' + mocks.state.idempotencyKey + '"');
    expect(html).toContain("Eligible days: monday."); expect(html).toContain("Confirm the dates");
    expect(html).toContain('type="checkbox" required=""'); expect(html).not.toContain('name="offerId"');
    expect(html).not.toContain('name="pointsCost"'); expect(html).not.toContain('name="fundingAttestationId"');
    expect(html).not.toContain('value="active"'); expect(mocks.save).not.toHaveBeenCalled(); expect(mocks.analyse).not.toHaveBeenCalled();
  });
  it("leaves unknown dates and redemption rules blank for human confirmation", () => {
    const html = render();
    for (const name of ["validFrom", "validTo", "redemptionLimitPerMember", "voucherValidityMinutes"]) {
      const input = html.match(new RegExp('<input[^>]*name="' + name + '"[^>]*>'))?.[0];
      expect(input).toContain('required=""'); expect(input).toContain('value=""');
    }
    expect(html).toContain("Missing from agreement");
  });
  it("hides stale suggestions after the agreement changes", () => {
    mocks.agreement = "The agreement has changed to a different deal.";
    const html = render();
    expect(html).not.toContain("Create reviewed draft"); expect(html).toContain("Analyse it again");
  });
  it("does not attach a draft from a different business", () => {
    mocks.state.businessId = "another-business";
    expect(render()).not.toContain("Create reviewed draft");
  });
  it("shows provider failure without an editable stale draft", () => {
    mocks.state = { status: "error", code: "unavailable", message: "Analysis unavailable" };
    const html = render(); expect(html).toContain('role="alert"'); expect(html).toContain("Analysis unavailable"); expect(html).not.toContain("Create reviewed draft");
  });
  it("announces a successful review even without warnings and supplies a focus target", () => {
    mocks.state.draft = { ...draft, warnings: [] };
    const html = render();
    expect(html).toContain("Analysis ready. Review the suggested details");
    expect(html).toContain('aria-live="polite"');
    expect(html).toMatch(/<h3[^>]*tabindex="-1"[^>]*>Check the details/);
  });
});
