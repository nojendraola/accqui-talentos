import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ summary: vi.fn(), claim: vi.fn(), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/rewards/referral-attribution", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rewards/referral-attribution")>(),
  getReferralAttributionSummary: mocks.summary,
}));
vi.mock("@/app/app/referrals/actions", () => ({ claimReferral: mocks.claim }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
import { ReferralAttributionError } from "@/lib/rewards/referral-attribution";
import ReferralsPage, { dynamic, metadata } from "@/app/app/referrals/page";
import { ReferralAttributionPanel } from "@/components/rewards/ReferralAttributionPanel";
import { referralAttributionShareHref, REFERRAL_REWARDS_NOTICE } from "@/lib/rewards/referral-attribution-contract";

const ownCode = `ref_${"A".repeat(43)}`;
const incomingCode = `ref_${"B".repeat(43)}`;
const key = "22eaa74d-d73b-4fcd-98e8-b74e52b5d815";
const summary = { code: ownCode, invitedCount: 3, verifiedCount: 2, honouredCount: 1 };
beforeEach(() => {
  vi.resetAllMocks();
  // This is a mocked page boundary, not an E2E test server or auth bypass.
  vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "true");
  mocks.summary.mockResolvedValue(summary);
  mocks.redirect.mockImplementation((location) => { throw new Error(`redirect:${location}`); });
  mocks.notFound.mockImplementation(() => { throw new Error("not-found"); });
});
afterEach(() => vi.unstubAllEnvs());

describe("referral page and server-rendered panel", () => {
  it("is dynamic, private from indexing and does not send referral referrers", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata).toMatchObject({ robots: { index: false, follow: false }, referrer: "no-referrer" });
  });
  it("has no disabled route read or claim", async () => {
    vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "false");
    await expect(ReferralsPage({ searchParams: Promise.resolve({ ref: incomingCode }) })).rejects.toThrow("not-found");
    expect(mocks.summary).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("prefills a link without a claim and shares only the caller's own code", async () => {
    const html = renderToStaticMarkup(await ReferralsPage({ searchParams: Promise.resolve({ ref: incomingCode }) }));
    expect(html).toContain(`href="${referralAttributionShareHref(ownCode)}"`);
    expect(html).not.toContain(`href="/app/referrals?ref=${ownCode}"`);
    expect(html).not.toContain("reauth=1");
    expect(html).toContain(`value="${incomingCode}"`);
    expect(html).toContain("Record referral attribution");
    expect(html).toContain(REFERRAL_REWARDS_NOTICE);
    expect(html).toContain("No emails are sent and no contacts are uploaded.");
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("renders a POST action form and manual copy button, never a GET claim link", () => {
    const html = renderToStaticMarkup(createElement(ReferralAttributionPanel, { summary, incomingCode, invalidLink: false, idempotencyKey: key }));
    expect(html).toContain("<form");
    // React handles function actions as POST, not query-driven writes.
    expect(html).not.toContain('method="get"');
    expect(html).not.toContain("/v1/referrals/claim");
    expect(html).toContain('type="button"');
    expect(html).toContain("Copy my share link");
    expect(html).toContain('name="idempotencyKey"');
    expect(html).toContain(key);
    expect(html).toContain('minLength="47"');
    expect(html).toContain('maxLength="47"');
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("does not silently pick one repeated referral query parameter", async () => {
    const html = renderToStaticMarkup(await ReferralsPage({ searchParams: Promise.resolve({ ref: [incomingCode, ownCode] }) }));
    expect(html).toContain("did not contain one valid referral code");
    expect(html).not.toContain(`value="${incomingCode}"`);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("preserves the validated referral through the page's GCP sign-in refusal", async () => {
    mocks.summary.mockRejectedValue(new ReferralAttributionError("unauthenticated"));
    await expect(ReferralsPage({ searchParams: Promise.resolve({ ref: incomingCode, email: "must-not-forward" }) })).rejects.toThrow("redirect:");
    const location = new URL(mocks.redirect.mock.calls[0][0], "https://rewards.example.test");
    expect(location.searchParams.get("next")).toBe(`/app/referrals?ref=${incomingCode}`);
    expect(location.searchParams.get("reauth")).toBe("1");
    expect(location.href).not.toContain("must-not-forward");
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("shows unavailable honestly instead of fabricated zero counts, codes or raw errors", async () => {
    mocks.summary.mockRejectedValue(new Error("internal-private-detail synthetic@example.test"));
    const html = renderToStaticMarkup(await ReferralsPage({ searchParams: Promise.resolve({ ref: incomingCode }) }));
    expect(html).toContain("temporarily unavailable");
    expect(html).toContain(REFERRAL_REWARDS_NOTICE);
    expect(html).not.toMatch(/internal-private-detail|synthetic@|Your share link|<dd>0/);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
