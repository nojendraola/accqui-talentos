import { describe, expect, it } from "vitest";
import { navigationReturnPath } from "@/lib/auth/navigation-return";
import { recoveryActionNext, recoveryHref, recoveryReturnPath } from "@/lib/auth/recovery-navigation";

const origin = "https://rewards.example.test";
const id = "00000000-0000-4000-8000-000000000001";
const ref = "ref_" + "a".repeat(43);

describe("proxy-owned navigation projection (not authorization)", () => {
  it.each([
    "/app/offer/" + id, "/app/vouchers/" + id, "/app/local-offers/" + id,
    "/app/referrals?ref=" + ref, `/app/rent/cases?privacyEvidenceId=${id}&privacyCaseId=${id}`,
    `/partners/portal/reports/performance?partner=${id}&days=90`, `/admin/rewards/businesses?business=${id}`,
    `/admin/rewards/privacy-cases?memberId=${id}&evidenceId=${id}&caseId=${id}`,
    "/admin/applications?status=shortlisted&sort=score&page=2",
    `/admin/applications/${id}?origin=in-progress&q=Synthetic&country=GB`,
    "/admin/stories?page=2&archivePage=3&spamPage=4",
  ])("preserves exact valid deep return: %s", (path) => {
    expect(navigationReturnPath(path, origin)).toBe(path);
  });

  it.each([
    "//evil.test/app", "/\\evil.test/app", "https://rewards.example.test/app", "/app/../admin",
    "/app/%2e%2e/admin", "/app/%252f/token", "/app//evil.test", "/appish", "/partners/portals",
    "/auth/reset?oobCode=secret", "/api/auth", "/admin\r\nsecret", "/app/" + "a".repeat(4096),
  ])("rejects invalid paths: %s", (path) => expect(navigationReturnPath(path, origin)).toBeNull());

  it("strips secrets, unrecognized fields and fragments while retaining valid selection", () => {
    const path = `/partners/portal/reports/performance?partner=${id}&token=private&days=30&email=private#secret`;
    expect(navigationReturnPath(path, origin)).toBe(`/partners/portal/reports/performance?partner=${id}&days=30`);
    expect(navigationReturnPath("/app?code=secret&access_token=private&next=%2Fauth%2Freset", origin)).toBe("/app");
  });

  it("omits duplicate/invalid selection rather than choosing one", () => {
    expect(navigationReturnPath(`/partners/portal/offers?partner=${id}&partner=${id}`, origin)).toBe("/partners/portal/offers");
    expect(navigationReturnPath("/partners/portal/reports/performance?partner=foreign&days=31", origin)).toBe("/partners/portal/reports/performance");
  });

  it("preserves the existing nested preferences continuation and sanitizes its query", () => {
    const next = `/app/referrals?ref=${ref}`;
    const path = `/app/preferences?mode=onboarding&next=${encodeURIComponent(next)}`;
    expect(navigationReturnPath(path, origin)).toBe(path);
    expect(navigationReturnPath(`/app/preferences?mode=onboarding&next=${encodeURIComponent("/app?token=secret")}`, origin)).toBe("/app/preferences?mode=onboarding&next=%2Fapp");
  });
});

describe("recovery carries navigation without carrying capabilities", () => {
  it("round trips the selected business and report period through request/reset/sign-in", () => {
    const next = `/partners/portal/reports/performance?partner=${id}&days=7`;
    for (const page of ["/auth/forgot", "/auth/reset", "/auth/signin"] as const) {
      const url = new URL(recoveryHref(page, next, origin), origin);
      expect(url.searchParams.get(page === "/auth/reset" ? "returnTo" : "next")).toBe(next);
      if (page === "/auth/reset") expect(url.searchParams.has("next")).toBe(false);
    }
  });
  it("reads only next from a safe local action continue URL", () => {
    const next = `/app/referrals?ref=${ref}`;
    expect(recoveryActionNext(undefined, `${origin}${recoveryHref("/auth/reset", next, origin)}&oobCode=private`, origin)).toBe(next);
    expect(recoveryActionNext(undefined, `https://evil.test/auth/reset?next=${encodeURIComponent(next)}`, origin)).not.toBe(next);
    expect(recoveryReturnPath("/auth/reset?oobCode=secret", origin)).not.toContain("secret");
    expect(recoveryReturnPath("/portal?tab=docs&code=secret&email=private", origin)).toBe("/portal?tab=docs");
  });
  it("keeps reauthentication explicit and separate from the destination", () => {
    const url = new URL(recoveryHref("/auth/signin", "/app/rent", origin, { reauth: true, resetSuccess: true }), origin);
    expect(url.searchParams.get("reauth")).toBe("1");
    expect(url.searchParams.get("next")).toBe("/app/rent");
    expect(url.searchParams.get("reset")).toBe("success");
  });
});
