import { describe, it, expect } from "vitest";
import { REWARDS_POLICIES, REWARDS_POLICIES_REQUIRE_REVIEW, isRewardsPolicySlug, currentRewardsPolicyHref } from "@/lib/legal/rewards-policies";
import { validEssentialAcknowledgement, ESSENTIAL_NOTICE_VERSION, ESSENTIAL_NOTICE_MAX_AGE_MS } from "@/lib/legal/essential-storage";
import { productRouteDecision } from "@/lib/product-surface";

describe("Rewards policy contract", () => {
  it("keeps unapproved disclosures visibly under review", () => expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true));
  it("does not silently substitute drafts for published assent", () => {
    expect(currentRewardsPolicyHref("terms")).toBe("/terms");
    expect(currentRewardsPolicyHref("privacy")).toBe("/privacy");
  });
  it("contains seven policy topics and separate company information with stable section anchors", () => {
    expect(Object.keys(REWARDS_POLICIES)).toEqual(["marketing", "company-information", "privacy", "terms", "cookies", "refunds", "accessibility", "content-standards"]);
    for (const policy of Object.values(REWARDS_POLICIES)) {
      expect(new Set(policy.sections.map((s) => s.id)).size).toBe(policy.sections.length);
      expect(policy.sections.every((s) => s.paragraphs.length > 0)).toBe(true);
    }
    expect(isRewardsPolicySlug("__proto__")).toBe(false);
    expect(isRewardsPolicySlug("privacy")).toBe(true);
  });
  it("limits the registered address to the company-information document", () => {
    const company = JSON.stringify(REWARDS_POLICIES["company-information"]);
    expect(company).toContain("17247422");
    expect(company).toContain("ZC164267");
    expect(company).toContain("708 Daniels House");
    for (const [slug, policy] of Object.entries(REWARDS_POLICIES)) {
      if (slug !== "company-information") expect(JSON.stringify(policy)).not.toContain("708 Daniels House");
    }
  });
  it("records the approved retention criteria without claiming runtime enforcement", () => {
    const text = JSON.stringify(REWARDS_POLICIES.privacy);
    expect(text).toContain("12 months from the final verification decision");
    expect(text).toContain("active dispute, fraud investigation or legal requirement");
    expect(text).toContain("not proof that the deployed deletion job implements it");
  });
  it("separates optional marketing choice from essential service messages", () => {
    const text = JSON.stringify(REWARDS_POLICIES.privacy);
    expect(text).toContain("separate, unticked opt-in");
    expect(text).toContain("not conditional on marketing consent");
  });
  it("discloses approved monthly economics without a cash-back guarantee", () => {
    const text = JSON.stringify(REWARDS_POLICIES.terms);
    expect(text).toContain("1,500 points"); expect(text).toContain("verified whole £1");
    expect(text).toContain("one award"); expect(text).toContain("no fixed cash value");
    expect(text).toContain("immediately available"); expect(text).toContain("original agreed conditions");
    expect(text).not.toContain("3,000");
  });
  it.each(["/legal", "/legal/privacy", "/cookies", "/refunds", "/accessibility"])("exposes %s on Rewards, not Careers", (path) => {
    expect(productRouteDecision("rewards", path)).toEqual({ action: "allow" });
    expect(productRouteDecision("careers", path)).toEqual({ action: "redirect", location: "/careers" });
  });
});

describe("essential notice, not consent", () => {
  const now = Date.UTC(2026, 9, 1);
  const record = (at: unknown = now, version = ESSENTIAL_NOTICE_VERSION) => JSON.stringify({ at, version, kind: "notice-only" });
  it.each([null, "bad json", "{}", '{"accepted":true,"at":1}', record(now + 1), record(now, "old"), record("yesterday"), record(now - ESSENTIAL_NOTICE_MAX_AGE_MS)])("does not trust malformed, old or future records (%s)", (raw) => expect(validEssentialAcknowledgement(raw, now)).toBe(false));
  it("recognises only the current bounded acknowledgement", () => {
    expect(validEssentialAcknowledgement(record(), now)).toBe(true);
    expect(validEssentialAcknowledgement(record(now - ESSENTIAL_NOTICE_MAX_AGE_MS + 1), now)).toBe(true);
  });
});
