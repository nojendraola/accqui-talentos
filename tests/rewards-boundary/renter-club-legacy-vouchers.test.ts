import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ identity: vi.fn(), status: vi.fn(), vouchers: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/rewards/renter-club-transport", () => ({ getRenterClubStatus: mocks.status }));
vi.mock("@/lib/offers-desk/repository", () => ({ vouchersForEmail: mocks.vouchers }));
vi.mock("@/lib/offers-desk/catalogue", () => ({ findDeskPartner: () => undefined, passDetails: () => undefined }));
import { WonVouchers } from "@/components/rewards/WonVouchers";
import { hasOriginalVoucherTerms, LEGACY_VOUCHER_TERMS_CUTOFF } from "@/lib/rewards/legacy-voucher-policy";

const voucherFixture = {
  id: "fixture", code: "PRIVATE_FIXTURE_CODE", partnerId: "fixture",
  partnerName: "Fixture business", offerKey: "fixture", offerTitle: "Fixture benefit",
  validUntil: "2026-10-26", terms: "Fixture terms", status: "issued",
  issuedAt: "2026-10-01T12:00:00Z",
};

beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: "fixture@example.test" } });
  mocks.status.mockResolvedValue({ rentVerified: true });
  mocks.vouchers.mockResolvedValue([voucherFixture]);
});
afterEach(() => vi.unstubAllEnvs());

describe("legacy voucher verified-rent boundary", () => {
  it("pins the founder-agreed cutoff independently of the implementation constant", () => {
    expect(LEGACY_VOUCHER_TERMS_CUTOFF).toBe("2026-09-30T20:00:08.000Z");
  });

  it.each([
    ["one millisecond before", "2026-09-30T20:00:07.999Z", true],
    ["exact boundary without milliseconds", "2026-09-30T20:00:08Z", false],
    ["exact boundary with milliseconds", "2026-09-30T20:00:08.000Z", false],
    ["one millisecond after", "2026-09-30T20:00:08.001Z", false],
    ["before in a positive offset", "2026-09-30T21:00:07.999+01:00", true],
    ["boundary in a positive offset", "2026-09-30T21:00:08+01:00", false],
    ["boundary in a negative offset", "2026-09-30T16:00:08-04:00", false],
    ["UTC ISO format emitted by the API", new Date("2026-09-29T12:00:00Z").toISOString(), true],
    ["PostgreSQL fractional offset format", "2026-09-30T20:00:07.999999+00:00", true],
    ["one fractional digit before", "2026-09-30T20:00:07.9Z", true],
    ["two fractional digits before", "2026-09-30T20:00:07.99Z", true],
    ["fractional digits at the boundary", "2026-09-30T20:00:08.000000+00:00", false],
    ["milliseconds before in a negative offset", "2026-09-30T16:00:07.999-04:00", true],
    ["milliseconds after in a positive offset", "2026-09-30T21:00:08.001+01:00", false],
    ["non-hour offset", "2026-10-01T01:45:07.999+05:45", true],
    ["local date before but UTC instant after", "2026-09-30T19:00:00-02:00", false],
    ["leap year", "2024-02-29T12:00:00Z", true],
    ["leap century", "2000-02-29T12:00:00Z", true],
  ] as const)("compares the instant, not timestamp text: %s", (_label, issuedAt, expected) => {
    expect(hasOriginalVoucherTerms(issuedAt)).toBe(expected);
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["whitespace", "   "],
    ["unparseable", "invalid"],
    ["invalid month", "2026-13-01T12:00:00Z"],
    ["impossible calendar date", "2026-02-30T12:00:00Z"],
    ["date without issuance time", "2026-09-30"],
    ["ambiguous timezone", "2026-09-30T19:59:59"],
    ["numeric text", "0"],
    ["number", 0],
    ["non-leap February 29", "2026-02-29T12:00:00Z"],
    ["non-leap century", "1900-02-29T12:00:00Z"],
    ["April 31", "2026-04-31T12:00:00+01:00"],
    ["zero day", "2026-09-00T12:00:00Z"],
    ["normalised hour 24", "2026-09-29T24:00:00Z"],
    ["invalid minute", "2026-09-29T12:60:00Z"],
    ["invalid second", "2026-09-29T12:00:60Z"],
    ["invalid offset hour", "2026-09-29T12:00:00+24:00"],
    ["invalid offset minute", "2026-09-29T12:00:00+00:60"],
    ["empty fractional part", "2026-09-29T12:00:00.Z"],
    ["trailing newline", "2026-09-29T12:00:00Z\n"],
    ["leading whitespace", " 2026-09-29T12:00:00Z"],
    ["trailing content", "2026-09-29T12:00:00Z junk"],
  ] as const)("never grants original terms for a malformed date: %s", (_label, issuedAt) => {
    // Model corrupt runtime data as well as malformed strings. The policy must
    // not convert missing issuance provenance into a legacy entitlement.
    expect(hasOriginalVoucherTerms(issuedAt as unknown as string)).toBe(false);
  });

  describe.each(["unverified", "unavailable"] as const)("%s rent status", (rentStatus) => {
    it.each([
      ["before", "2026-09-30T20:00:07.999Z", true],
      ["boundary", "2026-09-30T20:00:08Z", false],
      ["after", "2026-09-30T20:00:08.001Z", false],
      ["missing", undefined, false],
      ["invalid", "invalid", false],
      ["impossible calendar date", "2026-02-30T12:00:00Z", false],
    ] as const)("reveals only valid pre-boundary vouchers: %s", async (_label, issuedAt, visible) => {
      if (rentStatus === "unverified") mocks.status.mockResolvedValue({ rentVerified: false });
      else mocks.status.mockRejectedValue(new Error("PRIVATE_STATUS_FAILURE"));
      mocks.vouchers.mockResolvedValue([{ ...voucherFixture, issuedAt }]);

      const html = renderToStaticMarkup(await WonVouchers());
      expect(html.includes("PRIVATE_FIXTURE_CODE")).toBe(visible);
      expect(html.includes("Fixture benefit")).toBe(visible);
      expect(html).not.toContain("PRIVATE_STATUS_FAILURE");
      expect(mocks.status).toHaveBeenCalledTimes(1);
      expect(mocks.vouchers).toHaveBeenCalledExactlyOnceWith("fixture@example.test");
    });
  });

  it.each([undefined, "", "TRUE", "1", " true "])(
    "retains compatibility when the club flag is not exactly true (%s)", async (flag) => {
      vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
      mocks.status.mockRejectedValue(new Error("must not consult the disabled gate"));
      const html = renderToStaticMarkup(await WonVouchers());
      expect(html).toContain("PRIVATE_FIXTURE_CODE");
      expect(mocks.status).not.toHaveBeenCalled();
      expect(mocks.vouchers).toHaveBeenCalledExactlyOnceWith("fixture@example.test");
    },
  );

  it.each([undefined, ""])("requires a verified email before either read (%s)", async (verifiedEmail) => {
    mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail } });
    expect(await WonVouchers()).toBeNull();
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.vouchers).not.toHaveBeenCalled();
  });

  it("does not treat an ownership lookup failure as proof of any original voucher", async () => {
    mocks.status.mockResolvedValue({ rentVerified: false });
    mocks.vouchers.mockRejectedValue(new Error("PRIVATE_OWNER_FAILURE"));
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain("temporarily unavailable");
    expect(html).not.toContain("PRIVATE_OWNER_FAILURE");
    expect(html).not.toContain("PRIVATE_FIXTURE_CODE");
  });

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
