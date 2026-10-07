import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ model: vi.fn(), recent: vi.fn() }));
vi.mock("@/lib/rewards/view-model", () => ({ getRewardsViewModel: mocks.model }));
vi.mock("@/components/rewards/WonVouchers", () => ({ WonVouchers: () => null }));
vi.mock("@/components/rewards/RentEvidencePanel", () => ({ RentEvidencePanel: () => null }));
vi.mock("@/components/rewards/RenterClubPages", () => ({ RenterClubMembership: () => null, RenterClubConfirmationPage: () => null, RenterClubHistoryPage: () => null }));
vi.mock("@/components/rewards/RedemptionPages", () => ({ OfferDetailPage: () => null, VoucherPage: () => null }));
vi.mock("@/lib/rewards/gateway", () => ({ isVisitCheckInEnabled: () => false, isRedemptionEnabled: () => false, prepareRecentViewWrite: mocks.recent }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/rewards/google-places", () => ({ enrichPartnersWithGoogle: async (items: unknown) => items }));
import RewardsPage from "@/app/app/[[...section]]/page";
const model = { mode: "unavailable", balance: { available: 0, pending: 0, confirmed: 0 }, offers: [], partners: [], activity: [], journeys: [] };
beforeEach(() => { vi.clearAllMocks(); mocks.model.mockResolvedValue(model); });
afterEach(() => vi.unstubAllEnvs());
const render = async (path: string[]) => renderToStaticMarkup(await RewardsPage({ params: Promise.resolve({ section: path }) }));
describe("member navigation and ledger unknown-state fixes", () => {
  it.each([{ path: ["activity"] }, { path: [] }])("does not present an unavailable ledger as empty or zero on $path", async ({ path }) => {
    const html = await render(path);
    expect(html).toContain("Points activity is temporarily unavailable");
    expect(html).not.toContain("No points activity yet");
    expect(html).not.toMatch(/<(?:b|strong)>0<\//);
  });
  it("still distinguishes an authoritative empty account from an outage", async () => {
    mocks.model.mockResolvedValue({ ...model, mode: "live" });
    const html = await render(["activity"]);
    expect(html).toContain("No points activity yet"); expect(html).toContain("<strong>0</strong>");
  });
  it.each([["card"], ["rent", "typo"], ["offer"], ["partner", "id", "typo"], ["vouchers", "id", "typo"]].map(path => ({ path })))("rejects invented or surplus route segments $path before reading data", async ({ path }) => {
    await expect(render(path)).rejects.toThrow("NEXT_NOT_FOUND"); expect(mocks.model).not.toHaveBeenCalled();
  });
  it.each(["true", "false"])("advertises only the confirmed monthly rent policy with Club=%s", async flag => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    const html = await render(["rent"]);
    expect(html).toContain("1,500 points per rent month"); expect(html).not.toMatch(/3,000|lifetime pilot|launch pilot/);
  });
});
