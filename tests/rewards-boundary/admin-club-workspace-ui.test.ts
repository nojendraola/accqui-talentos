// Server-rendered UI with reader doubles. Not browser or hosted acceptance.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ snapshot: vi.fn() }));
vi.mock("@/lib/rewards/admin-club-workspace", async (original) => ({
  ...await original<typeof import("@/lib/rewards/admin-club-workspace")>(), getAdminClubWorkspace: mocks.snapshot,
}));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: vi.fn() }));
import { AdminClubWorkspace } from "@/components/rewards/AdminClubWorkspace";

const id = "00000000-0000-4000-8000-000000000001";
const period = { periodStart: "2026-09-02T12:00:00.000Z", periodEnd: "2026-10-02T12:00:00.000Z" };
const item = { id, memberId: id, partnerId: id, offerId: id, status: "honoured",
  activatedAt: "2026-10-01T10:00:00.000Z", liveUntil: "2026-10-01T10:30:00.000Z", honouredAt: "2026-10-01T10:10:00.000Z",
  spendBand: "10_24", spendReportedAt: "2026-10-01T11:00:00.000Z" };
const summary = { ...period, activationCount: "9007199254740993", honouredCount: "200", uniqueMembers: "180", repeatMembers: "10", declaredSpendCount: "5",
  spendBands: { under_10: "1", "10_24": "1", "25_49": "1", "50_99": "1", "100_plus": "1" } };
async function render(searchParams: Record<string, string | string[] | undefined> = {}) {
  return renderToStaticMarkup(await AdminClubWorkspace({ searchParams }));
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.snapshot.mockResolvedValue({ activity: { state: "ready", data: { ...period, items: [item], nextCursor: "synthetic_cursor" } },
    summary: { state: "ready", data: summary } });
});
describe("Club Daily workspace UI", () => {
  it("uses official artwork, aggregate cards and responsive activity table/cards with honest report labels", async () => {
    const html = await render();
    expect(html).toContain('/accqui-logo.svg');
    expect(html).toContain('rw-stat-grid');
    expect(html).toContain('9,007,199,254,740,993');
    expect(html).toContain('Business honoured');
    expect(html).toContain('Repeat members');
    expect(html).toContain('At least two honoured benefits in this cohort');
    expect(html).toContain('Optional self-reported spend bands');
    expect(html).toContain('do not establish revenue, payments or savings');
    expect(html).toContain('rw-table-wrap hidden md:block');
    expect(html).toContain('md:hidden');
    expect(html).toContain('aria-label="Club activity cards"');
    expect(html).toContain('scope="col"');
    expect(html).toContain('dateTime="2026-10-01T10:00:00.000Z"');
    expect(html).toContain('Start inclusive, end exclusive');
    expect(html).toContain('Active, non-erased members and active businesses only');
    expect(html).toContain('£10–£24.99');
    expect(html).not.toMatch(/Confirm benefit|Approve|Award|Download|Redeem|<form[^>]+method="post"/i);
  });
  it("submits only GET filters and preserves all filters/period on continuation", async () => {
    const html = await render({ memberId: id, partnerId: id, offerId: id, status: "honoured", limit: "10" });
    expect(html).toMatch(/<form[^>]*action="\/admin\/rewards\/club"[^>]*method="get"/);
    expect(html).toContain('value="' + id + '"');
    expect(html).toContain('cursor=synthetic_cursor');
    expect(html).toContain('periodEnd=2026-10-02T12%3A00%3A00.000Z');
    for (const key of ['memberId', 'partnerId', 'offerId']) expect(html).toContain(`${key}=${id}`);
    expect(html).toContain('status=honoured');
    expect(html).toContain('limit=10');
  });
  it.each(["disabled", "forbidden", "unavailable"])("shows %s without invented empty counts", async (state) => {
    mocks.snapshot.mockResolvedValue({ activity: { state }, summary: { state } });
    const html = await render({ partnerId: id });
    expect(html).toContain('role="status"');
    expect(html).toContain('No activity counts are available');
    expect(html).toContain('value="' + id + '"');
    expect(html).not.toMatch(/rw-stat-grid|No matching Club activity|<strong>0<\/strong>|<table/);
  });
  it("rejects invalid filters without requesting data", async () => {
    const html = await render({ memberId: "private@example.test" });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Use full UUID references');
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
  it("keeps a summary failure distinct from the bounded activity page", async () => {
    mocks.snapshot.mockResolvedValue({ activity: { state: "ready", data: { ...period, items: [item] } }, summary: { state: "unavailable" } });
    const html = await render();
    expect(html).toContain('Aggregate counts are unavailable');
    expect(html).toContain('a page of activity, not totals');
    expect(html).toContain('<table');
    expect(html).not.toContain('rw-stat-grid');
  });
  it("renders authoritative empty data and omits continuation on the last page", async () => {
    mocks.snapshot.mockResolvedValue({ activity: { state: "ready", data: { ...period, items: [] } },
      summary: { state: "ready", data: { ...summary, activationCount: "0", honouredCount: "0", uniqueMembers: "0", repeatMembers: "0", declaredSpendCount: "0",
        spendBands: { under_10: "0", "10_24": "0", "25_49": "0", "50_99": "0", "100_plus": "0" } } } });
    const html = await render();
    expect(html).toContain('No matching Club activity');
    expect(html).toMatch(/<strong[^>]*>0<\/strong>/);
    expect(html).not.toContain('Next activity');
    expect(html).not.toContain('unavailable');
  });
  it("retains expired activations with their actual stored lifecycle and no confirmation action", async () => {
    mocks.snapshot.mockResolvedValue({ activity: { state: "ready", data: { ...period,
      items: [{ ...item, status: "activated", honouredAt: null, spendBand: null, spendReportedAt: null }] } }, summary: { state: "unavailable" } });
    const html = await render();
    expect(html).toContain('Activation expired · retained');
    expect(html).toContain('Not reported');
    expect(html).not.toContain('Confirm benefit');
  });
  it("never renders noncontract evidence, till, staff or coordinate values from a reader double", async () => {
    const extra = { reference: "RCL-PRIVATE", email: "PRIVATE_EMAIL", coordinates: "PRIVATE_COORDINATES", document: "PRIVATE_DOCUMENT", staff: "PRIVATE_STAFF" };
    mocks.snapshot.mockResolvedValue({ activity: { state: "ready", data: { ...period, items: [{ ...item, ...extra }] } }, summary: { state: "ready", data: { ...summary, ...extra } } });
    const html = await render();
    for (const value of Object.values(extra)) expect(html).not.toContain(value);
  });
});
