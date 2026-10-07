// Actual source, synthetic assignments/readers. No hosted session or service call.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const mocks = vi.hoisted(() => ({ access: vi.fn(), workspace: vi.fn(), history: vi.fn(), analytics: vi.fn(), report: vi.fn(), loyalty: vi.fn(), pathname: "/partners/portal/overview", query: "" }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
vi.mock("@/lib/rewards/partner-workspace", () => ({ getPartnerWorkspace: mocks.workspace, getPartnerRedemptions: mocks.history, getPartnerAnalytics: mocks.analytics, isPartnerRedemptionEnabled: () => true,
  PartnerWorkspaceError: class extends Error { constructor(message: string, readonly status?: number) { super(message); } } }));
vi.mock("@/lib/rewards/partner-reports", () => ({ getPartnerPerformanceReport: mocks.report, PARTNER_REPORT_PATH: "/partners/portal/reports/performance" }));
vi.mock("@/lib/rewards/merchant-loyalty-partner", () => ({ getPartnerLoyaltyDashboard: mocks.loyalty }));
vi.mock("@/components/rewards/ClubPartnerActivity", () => ({ ClubPartnerActivity: () => null }));
vi.mock("@/components/rewards/PartnerAccessStatus", () => ({ PartnerAccessStatus: () => createElement("p", null, "No business access") }));
vi.mock("@/components/rewards/PartnerDealAssistant", () => ({ PartnerDealAssistant: () => null }));
vi.mock("@/app/partners/portal/actions", () => ({ savePartnerOffer: vi.fn(), setPartnerOfferStatus: vi.fn(), updatePartnerLocation: vi.fn(), updatePartnerProfile: vi.fn(), validateRewardCode: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useSearchParams: () => new URLSearchParams(mocks.query), redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: "a" }));
import Page from "@/app/partners/portal/[[...section]]/page";
import ReportPage from "@/app/partners/portal/reports/performance/page";
import LoyaltyPage from "@/app/partners/portal/loyalty/page";
import { PartnerPortalNav } from "@/components/rewards/PartnerPortalNav";
import { PartnerWorkspaceError } from "@/lib/rewards/partner-workspace";
import { partnerPortalHref } from "@/app/partners/portal/navigation";

const first = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const second = "e40f2b5c-47ec-4693-b675-599ef94aaf37";
const foreign = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const render = async (partner?: string | string[], section = "business") => renderToStaticMarkup(await Page({ params: Promise.resolve({ section: [section] }), searchParams: Promise.resolve({ partner }) }));
beforeEach(() => {
  vi.resetAllMocks(); mocks.pathname = "/partners/portal/overview"; mocks.query = `partner=${second}`;
  mocks.access.mockResolvedValue({ state: "ready", assignments: [{ id: first, partner_id: first, status: "active" }, { id: second, partner_id: second, status: "active" }] });
  mocks.workspace.mockImplementation(id => Promise.resolve({ id, name: id === second ? "Selected business" : "First business", tags: [], category: "Cafe", description: "Description", brandTint: "#112233", locations: [], offers: [] }));
  mocks.history.mockResolvedValue([]); mocks.analytics.mockResolvedValue(null);
});
describe("business tenant selection and recovery", () => {
  it.each([foreign, "broken", "", [first], [first, second]])("denies explicit inaccessible/malformed selection %j without fallback reads", async partner => {
    expect(await render(partner)).toContain("Business access could not be confirmed"); expect(mocks.workspace).not.toHaveBeenCalled();
  });
  it("defaults only an absent selection and reads the exact selected assignment", async () => {
    expect(await render()).toContain("First business"); expect(await render(second)).toContain("Selected business");
    expect(mocks.workspace.mock.calls.map(call => call[0])).toEqual([first, second]);
  });
  it("keeps selected partner in every tab and marks the overview alias active", () => {
    const html = renderToStaticMarkup(createElement(PartnerPortalNav, { links: [["/partners/portal", "Overview"], ["/partners/portal/offers", "Offers"]] }));
    expect(html).toContain(`href="/partners/portal?partner=${second}" aria-current="page"`);
    expect(html).toContain(`href="/partners/portal/offers?partner=${second}"`);
  });
  it("keeps selected business through read failure recovery", async () => {
    mocks.workspace.mockRejectedValue(new PartnerWorkspaceError("Private transport error", 503));
    const html = await render(second);
    expect(html).toContain(`href="/partners/portal/business?partner=${second}"`); expect(html).toContain("Business tools are unavailable"); expect(html).not.toContain("temporarily switched off");
  });
  it("preserves an expired child destination and selected business for reauthentication", async () => {
    mocks.access.mockResolvedValue({ state: "unauthenticated" });
    await expect(render(second, "offers")).rejects.toThrow(`REDIRECT:/auth/signin?reauth=1&next=${encodeURIComponent(`/partners/portal/offers?partner=${second}`)}`);
  });
  it("displays unavailable history without inventing an empty result", async () => {
    mocks.history.mockRejectedValue(new Error("History timeout"));
    expect(await render(second, "validate")).toContain("Redemption history is unavailable");
    mocks.history.mockResolvedValue([]); expect(await render(second, "validate")).toContain("No redeemed rewards were returned");
  });
  it("keeps report partner and days during recovery and reader reauthentication", async () => {
    mocks.report.mockResolvedValue({ state: "unavailable" });
    const props = { searchParams: Promise.resolve({ partner: second, days: "90" }) };
    expect(renderToStaticMarkup(await ReportPage(props))).toContain(`href="/partners/portal/reports/performance?partner=${second}&amp;days=90"`);
    mocks.report.mockResolvedValue({ state: "unauthenticated" });
    await expect(ReportPage(props)).rejects.toThrow(encodeURIComponent(`/partners/portal/reports/performance?partner=${second}&days=90`));
  });
  it("keeps loyalty recovery and reader authentication on the selected business", async () => {
    mocks.loyalty.mockResolvedValue({ state: "unavailable" });
    const props = { searchParams: Promise.resolve({ partner: second }) };
    expect(renderToStaticMarkup(await LoyaltyPage(props))).toContain(`href="/partners/portal/loyalty?partner=${second}"`);
    mocks.loyalty.mockResolvedValue({ state: "authentication" }); await expect(LoyaltyPage(props)).rejects.toThrow(encodeURIComponent(`/partners/portal/loyalty?partner=${second}`));
  });
  it("projects only valid selection and supported report periods", () => {
    expect(partnerPortalHref("/partners/portal/offers", [second], "999")).toBe("/partners/portal/offers");
  });
  it.each(["business", "offers", "locations", "validate"])("scopes %s form state to the selected business", async section => {
    const tree = await Page({ params: Promise.resolve({ section: [section] }), searchParams: Promise.resolve({ partner: second }) });
    const keys: (string | null)[] = [];
    const visit = (node: ReactNode) => Children.forEach(node, child => {
      if (!isValidElement<{ children?: ReactNode }>(child)) return;
      keys.push(child.key); visit(child.props.children);
    });
    visit(tree); expect(keys).toContain(second);
  });
});
