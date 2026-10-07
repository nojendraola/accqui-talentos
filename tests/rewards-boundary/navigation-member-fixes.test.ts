import { renderToPipeableStream } from "react-dom/server";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ model: vi.fn(), recent: vi.fn() }));
vi.mock("@/lib/rewards/view-model", () => ({ getRewardsViewModel: mocks.model }));
vi.mock("@/components/rewards/WonVouchers", () => ({ WonVouchers: () => null }));
vi.mock("@/components/rewards/RentEvidencePanel", () => ({ RentEvidencePanel: () => null }));
vi.mock("@/components/rewards/RenterClubPages", () => ({ RenterClubMembership: () => null, RenterClubConfirmationPage: () => null, RenterClubHistoryPage: () => null }));
vi.mock("@/components/rewards/RedemptionPages", () => ({ OfferDetailPage: () => null, VoucherPage: () => null }));
vi.mock("@/lib/rewards/gateway", () => ({ isVisitCheckInEnabled: () => false, isRedemptionEnabled: () => false, prepareRecentViewWrite: mocks.recent }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/rewards/google-places", () => ({ enrichPartnersWithGoogle: async (items: unknown) => items }));
import RewardsPage from "@/app/app/[[...section]]/page";
const model = { mode: "unavailable", balance: { available: 0, pending: 0, confirmed: 0 }, offers: [], partners: [], activity: [], journeys: [] };
beforeEach(() => { vi.clearAllMocks(); mocks.model.mockResolvedValue(model); mocks.recent.mockResolvedValue(async () => {}); });
afterEach(() => vi.unstubAllEnvs());
const render = async (path: string[]): Promise<string> => {
  const tree = await RewardsPage({ params: Promise.resolve({ section: path }) });
  return new Promise((resolve, reject) => {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on("data", chunk => chunks.push(Buffer.from(chunk)));
    output.on("end", () => resolve(Buffer.concat(chunks).toString()));
    output.on("error", reject);
    const stream = renderToPipeableStream(tree, { onAllReady: () => stream.pipe(output), onError: reject });
  });
};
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
  it("renders business-managed opening periods without needing Google enrichment", async () => {
    mocks.model.mockResolvedValue({ ...model, mode: "live", partners: [{ slug: "synthetic", name: "Synthetic Place", category: "Cafe", area: "Leeds", tint: "#d5e6ff", detail: "Synthetic only", ownedOpeningHours: [{ day: 1, opens: "08:00", closes: "12:00" }, { day: 1, opens: "17:00", closes: "22:00" }], ownedHoursLocationName: "Main venue" }] });
    const html = await render(["partner", "synthetic"]);
    expect(html).toContain("Business hours"); expect(html).toContain("Main venue");
    expect(html).toContain("08:00–12:00, 17:00–22:00"); expect(html).not.toContain("Google hours");
  });
});
