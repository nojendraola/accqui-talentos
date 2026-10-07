// Rendering and mocked service boundaries; not live database or browser evidence.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminBusinessDetail } from "@/lib/rewards/web-admin-ops";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), list: vi.fn(), detail: vi.fn(), save: vi.fn(), assistant: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/rewards/web-admin-ops", () => ({ listAdminBusinesses: mocks.list, getAdminBusiness: mocks.detail, listAdminAudit: vi.fn() }));
vi.mock("@/app/admin/rewards/operations-actions", () => ({ saveAdminLocation: mocks.save, saveAdminOffer: mocks.save, updateAdminBusinessProfile: mocks.save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/rewards/AdminCommandButton", () => ({ AdminCommandButton: (props: { type: string; idempotencyKey: string; disabled: boolean }) => React.createElement("button", { "data-command": props.type, "data-key": props.idempotencyKey, disabled: props.disabled }, props.type) }));
vi.mock("@/components/rewards/AdminDealAssistant", () => ({ AdminDealAssistant: (props: { businessId: string }) => { mocks.assistant(props); return React.createElement("div", null, "AI review for " + props.businessId); } }));

import { AdminOffersWorkspace } from "@/components/rewards/AdminOffersWorkspace";
import { AdminBusinessOperations } from "@/components/rewards/AdminBusinessOperations";
import { filterAdminBusinesses, filterAdminOffers } from "@/components/rewards/AdminBusinessDirectory";

function business(index = 1): AdminBusinessDetail {
  return { id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, name: `Business ${index}`, legalName: `Business ${index} Ltd`, category: "Cafe", status: "active", published: false, ready: false, readinessIssues: ["Add funding"], description: "A real service description.", tags: ["coffee"], brandTint: "#355cff", version: 1, activeJourneyCount: 0, activeOfferCount: 1, locationCount: 0, visibleLocationCount: 0, locations: [], journeys: [], offers: [{ id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`, title: `Offer ${index}`, description: "Agreed member benefit", type: "discount", discountPercent: 10, status: "draft", terms: "Agreed terms", validFrom: "2026-10-01", validTo: "2026-10-31", redemptionLimitPerMember: 1, voucherValidityMinutes: 10 }] };
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.authorize.mockResolvedValue({ role: "super_admin" }); mocks.credential.mockResolvedValue("server-bearer");
  mocks.list.mockResolvedValue({ state: "ok", data: [business()] });
  mocks.detail.mockImplementation(async (_token, id) => ({ state: "ok", data: business(Number(id.slice(-12))) }));
});

describe("Business and Offers modules", () => {
  it("keeps one consistent page h1 on ready, missing-credential and API failure states", async () => {
    const ready = renderToStaticMarkup(await AdminOffersWorkspace());
    mocks.credential.mockRejectedValueOnce(new Error("missing session"));
    const noSession = renderToStaticMarkup(await AdminOffersWorkspace());
    mocks.list.mockResolvedValueOnce({ state: "unavailable" });
    const unavailable = renderToStaticMarkup(await AdminOffersWorkspace());
    for (const html of [ready, noSession, unavailable]) {
      expect(html.match(/<h1\b/g)).toHaveLength(1);
      expect(html).toContain('id="offers-workspace-title"');
      expect(html).toContain("Make every offer count.");
    }
    expect(noSession).toContain("A current super-admin session is required");
    expect(unavailable).toContain("Offers could not be loaded");
  });
  it.each([AdminOffersWorkspace, AdminBusinessOperations])("requires super-admin access before directory reads", async (component) => {
    mocks.authorize.mockRejectedValue(new Error("denied"));
    const html = renderToStaticMarkup(await component());
    expect(html).toContain("super-admin session"); expect(mocks.credential).not.toHaveBeenCalled(); expect(mocks.list).not.toHaveBeenCalled();
  });
  it.each(["forbidden", "disabled", "unavailable"])("renders %s without fabricated zero totals", async (state) => {
    mocks.list.mockResolvedValue({ state });
    const html = renderToStaticMarkup(await AdminOffersWorkspace());
    expect(html).toContain("Offers could not be loaded"); expect(html).not.toContain("Loaded offer summary"); expect(mocks.detail).not.toHaveBeenCalled();
  });
  it("uses at most four concurrent authenticated business detail reads", async () => {
    const businesses = Array.from({ length: 11 }, (_, index) => business(index + 1));
    mocks.list.mockResolvedValue({ state: "ok", data: businesses });
    let active = 0; let peak = 0;
    mocks.detail.mockImplementation(async (_token, id: string) => {
      active++; peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1)); active--;
      return { state: "ok", data: businesses.find((item) => item.id === id) };
    });
    const html = renderToStaticMarkup(await AdminOffersWorkspace());
    expect(peak).toBe(4); expect(mocks.detail).toHaveBeenCalledTimes(11);
    for (const call of mocks.detail.mock.calls) expect(call[0]).toBe("server-bearer");
    expect(html).toContain("11 of 11 businesses"); expect(html).toContain("Offer 11"); expect(html).not.toContain("server-bearer");
  });
  it("excludes failures and mismatched records and clearly marks partial counts", async () => {
    mocks.list.mockResolvedValue({ state: "ok", data: [business(1), business(2), business(3)] });
    mocks.detail.mockResolvedValueOnce({ state: "ok", data: business(1) }).mockResolvedValueOnce({ state: "unavailable" }).mockResolvedValueOnce({ state: "ok", data: business(99) });
    const html = renderToStaticMarkup(await AdminOffersWorkspace());
    expect(html).toContain("Loaded 1 of 3 businesses"); expect(html).toContain("Some businesses could not be loaded"); expect(html).toContain("Offer 1"); expect(html).not.toContain("Offer 99");
  });
  it("shows unavailable details rather than empty offer totals when every read fails", async () => {
    mocks.detail.mockResolvedValue({ state: "forbidden" });
    const html = renderToStaticMarkup(await AdminOffersWorkspace());
    expect(html).toContain("Business offer details are unavailable"); expect(html).not.toContain("Loaded offer summary"); expect(html).not.toContain("No offers in the loaded businesses");
  });
  it("loads the selected authorized business and labels the pilot desk accurately", async () => {
    const html = renderToStaticMarkup(await AdminOffersWorkspace({ selectedBusinessId: business().id }));
    expect(mocks.assistant).toHaveBeenCalledWith(expect.objectContaining({ businessId: business().id }));
    expect(html).toContain('href="/offers-desk"');
    expect(html).toContain("Pilot offers desk (distribution vouchers)");
    expect(html).toContain("separate recipient voucher store");
    expect(html).toContain("desk access is checked when you open it");
    expect(html).toContain("AI deal assistant");
    expect(html).toContain("#offer-" + business().offers[0].id);
    expect(mocks.detail).toHaveBeenCalledTimes(1);
  });
  it("can authorize a selected business outside the first directory page", async () => {
    const html = renderToStaticMarkup(await AdminOffersWorkspace({ selectedBusinessId: business(101).id }));
    expect(mocks.detail).toHaveBeenCalledWith("server-bearer", business(101).id);
    expect(html).toContain("AI review for " + business(101).id);
  });
  it("does not render the AI assistant for a suspended selected business", async () => {
    mocks.detail.mockResolvedValue({ state: "ok", data: { ...business(), status: "suspended" } });
    const html = renderToStaticMarkup(await AdminOffersWorkspace({ selectedBusinessId: business().id }));
    expect(mocks.assistant).not.toHaveBeenCalled(); expect(html).toContain("Select an active business");
  });
  it("keeps creation with the parent and never performs commands on rendering", async () => {
    const html = renderToStaticMarkup(await AdminBusinessOperations());
    expect(html).toContain('href="#new-partner"'); expect(html).toContain("Business directory"); expect(html).not.toContain("Invite team");
    expect(html).toContain("data-command=\"catalogue.partner.publish\""); expect(html).toContain("disabled"); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("renders grouped editor forms with independent keys and all existing field names", async () => {
    const html = renderToStaticMarkup(await AdminBusinessOperations({ selectedBusinessId: business().id }));
    for (const field of ["displayName", "tags", "brandTint", "latitude", "longitude", "opens-0", "closes-6", "pointsCost", "benefitValuePence", "fundingAttestationId", "voucherValidityMinutes", "maxRedemptions"]) expect(html).toContain(`name="${field}"`);
    const keys = [...html.matchAll(/name="idempotencyKey" value="([^"]+)"/g)].map((match) => match[1]);
    expect(keys.length).toBe(4); expect(new Set(keys).size).toBe(4); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("renders every split-day period in the location editor", async () => {
    const item = business();
    item.locations = [{ id: "20000000-0000-4000-8000-000000000001", name: "Venue", address: "Synthetic street", postcode: "AB1 2CD", status: "active", latitude: 51, longitude: 0, visible: true, primary: true, openingHours: [{ day: 1, opens: "12:00", closes: "14:00" }, { day: 1, opens: "17:00", closes: "22:00" }] }];
    mocks.detail.mockResolvedValue({ state: "ok", data: item });
    const html = renderToStaticMarkup(await AdminBusinessOperations({ selectedBusinessId: item.id }));
    for (const time of ["12:00", "14:00", "17:00", "22:00"]) expect(html).toContain(`value="${time}"`);
    expect(html).toContain("Mon opening time, period 2"); expect(html).toContain("Add Mon opening period");
  });
  it("filters names, tags, category and publication requirements together", () => {
    const items = [business(1), { ...business(2), ready: true }, { ...business(3), category: "Gym", tags: ["fitness"] }];
    expect(filterAdminBusinesses(items, "COFFEE business", "ready", "Cafe").map((item) => item.id)).toEqual([business(2).id]);
    expect(filterAdminBusinesses(items, "coffee", "needs-work", "Cafe")).toHaveLength(1);
    expect(filterAdminBusinesses(items, "no match", "all", "all")).toEqual([]);
  });
  it("uses offer status and funding references without inferring eligibility", () => {
    const rows = [business(1), business(2)].map((item) => ({ businessId: item.id, businessName: item.name, published: false, businessStatus: item.status, offer: item.offers[0] }));
    rows[1].offer = { ...rows[1].offer, status: "active", fundingAttestationId: "reference" };
    expect(filterAdminOffers(rows, "offer", "funding", "all")).toEqual([rows[0]]);
    expect(filterAdminOffers(rows, "business 2", "active", business(2).id)).toEqual([rows[1]]);
    expect(filterAdminOffers(rows, "", "expired", "all")).toEqual([]);
  });
});
