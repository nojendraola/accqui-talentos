import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ identity: vi.fn(), status: vi.fn(), vouchers: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/rewards/renter-club-transport", () => ({ getRenterClubStatus: mocks.status }));
vi.mock("@/lib/offers-desk/repository", () => ({ vouchersForEmail: mocks.vouchers }));
vi.mock("@/lib/offers-desk/catalogue", () => ({ findDeskPartner: () => undefined, passDetails: () => undefined }));
import { WonVouchers } from "@/components/rewards/WonVouchers";
import { hasOriginalVoucherTerms, LEGACY_VOUCHER_TERMS_CUTOFF } from "@/lib/rewards/legacy-voucher-policy";

beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: "fixture@example.test" } });
  mocks.status.mockResolvedValue({ rentVerified: true });
  mocks.vouchers.mockResolvedValue([{ id: "fixture", code: "PRIVATE_FIXTURE_CODE", partnerId: "fixture", partnerName: "Fixture business", offerKey: "fixture", offerTitle: "Fixture benefit", validUntil: "2026-10-26", terms: "Fixture terms", status: "issued", issuedAt: "2026-10-01T12:00:00Z" }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("legacy voucher verified-rent boundary", () => {
  it("does not reveal any new voucher without verified rent", async () => {
    mocks.status.mockResolvedValue({ rentVerified: false });
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain('href="/app/rent"');
    expect(html).not.toContain("PRIVATE_FIXTURE_CODE");
    expect(mocks.vouchers).toHaveBeenCalledWith("fixture@example.test");
  });
  it("preserves original terms for existing vouchers, never missing or boundary dates", async () => {
    expect(hasOriginalVoucherTerms("2026-09-29T12:00:00Z")).toBe(true);
    expect(hasOriginalVoucherTerms(LEGACY_VOUCHER_TERMS_CUTOFF)).toBe(false);
    expect(hasOriginalVoucherTerms("invalid")).toBe(false);
    mocks.status.mockResolvedValue({ rentVerified: false });
    mocks.vouchers.mockResolvedValue([{ id: "old", code: "ORIGINAL_FIXTURE_CODE", partnerId: "fixture", partnerName: "Fixture business", offerKey: "fixture", offerTitle: "Fixture benefit", validUntil: "2026-10-26", terms: "Original fixture terms", status: "issued", issuedAt: "2026-09-29T12:00:00Z" }]);
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain("ORIGINAL_FIXTURE_CODE"); expect(html).toContain("original terms");
  });
  it("fails closed on status failure without leaking an error or voucher", async () => {
    mocks.status.mockRejectedValue(new Error("private details"));
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain("temporarily unavailable");
    expect(html).not.toContain("private details");
    expect(html).not.toContain("PRIVATE_FIXTURE_CODE");
    expect(mocks.vouchers).toHaveBeenCalledWith("fixture@example.test");
  });
  it("preserves only independently-owned original vouchers when the rent status read is unavailable", async () => {
    mocks.status.mockRejectedValue(new Error("private details"));
    mocks.vouchers.mockResolvedValue([
      { id: "old", code: "ORIGINAL_FIXTURE_CODE", partnerId: "fixture", partnerName: "Fixture business", offerKey: "fixture", offerTitle: "Original benefit", validUntil: "2026-10-26", terms: "Original terms", status: "issued", issuedAt: "2026-09-29T12:00:00Z" },
      { id: "new", code: "NEW_FIXTURE_CODE", partnerId: "fixture", partnerName: "Fixture business", offerKey: "fixture", offerTitle: "New benefit", validUntil: "2026-10-26", terms: "New terms", status: "issued", issuedAt: "2026-10-01T12:00:00Z" },
    ]);
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain("ORIGINAL_FIXTURE_CODE");
    expect(html).not.toContain("NEW_FIXTURE_CODE");
    expect(html).not.toContain("private details");
    expect(html).toContain("new offer access has not been granted");
  });
  it("uses the verified email after the server grants rent access", async () => {
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain("PRIVATE_FIXTURE_CODE");
    expect(html).not.toContain("Boarding pass");
    expect(mocks.vouchers).toHaveBeenCalledWith("fixture@example.test");
  });
  it("retains default-off legacy compatibility and refuses missing identity", async () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
    expect(renderToStaticMarkup(await WonVouchers())).toContain("PRIVATE_FIXTURE_CODE");
    expect(mocks.status).not.toHaveBeenCalled();
    mocks.vouchers.mockClear(); mocks.identity.mockResolvedValue({ ok: false });
    expect(await WonVouchers()).toBeNull(); expect(mocks.vouchers).not.toHaveBeenCalled();
  });
});
