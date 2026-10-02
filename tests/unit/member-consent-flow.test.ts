// Pure release/navigation checks only. No Auth, cloud, consent receipts or rollout.
import { describe, expect, it } from "vitest";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
import { isMemberConsentFlowEnabled, memberConsentPostLoginPath, memberConsentReturnPath } from "@/lib/rewards/consent-flow";

const candidate: NodeJS.ProcessEnv = { NODE_ENV: "test", REWARDS_MEMBER_CONSENTS_ENABLED: "true", ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform" };

describe("member consent release gate (current reviewed source, no gate bypass)", () => {
  it("keeps the draft review gate closed even with exact candidate flags", () => {
    expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
    expect(isMemberConsentFlowEnabled(candidate)).toBe(false);
  });
  it("defaults off with no feature configuration", () => expect(isMemberConsentFlowEnabled({ NODE_ENV: "test" })).toBe(false));
  it.each([undefined, "false", "TRUE", " true ", "1"])("never enables for nonexact flag %s", (flag) => {
    expect(isMemberConsentFlowEnabled({ ...candidate, REWARDS_MEMBER_CONSENTS_ENABLED: flag })).toBe(false);
  });
  it.each(["careers", "main", "", undefined])("does not activate surface %s", (surface) => {
    expect(isMemberConsentFlowEnabled({ ...candidate, ACCQUI_PRODUCT_SURFACE: surface })).toBe(false);
  });
  it.each([undefined, "supabase", "dual", "IDENTITY-PLATFORM", " identity-platform "])("does not activate identity mode %s", (mode) => {
    expect(isMemberConsentFlowEnabled({ ...candidate, ACCQUI_BROWSER_IDENTITY_MODE: mode })).toBe(false);
  });
});

describe("member-only consent destinations", () => {
  it.each(["/app", "/app/referrals", "/app/referrals?from=club", "/app/rent", "/app/activity", "/app/local-offers"])("preserves valid destination %s", (path) => {
    expect(memberConsentReturnPath(path)).toBe(path);
  });
  it.each([
    undefined, null, 0, {}, "", "https://evil.example.test/app", "https://rewards.example.test/app",
    "//evil.example.test/app", "javascript:alert(1)", "/\\evil.example.test/app", "/app\\referrals",
    "/%61pp/referrals", "/app/%72eferrals", "/app/%2e%2e/admin", "/app/%252e%252e/admin", "/app/%2f%2fevil.example.test",
    "/app/../../admin", "/app/referrals/../rent", "/app/./referrals", "/app/../app/referrals", "/app//account", "/app//preferences",
    "/app/referrals#loop", "/app\n/referrals", "/app/referrals ", `/app/${"a".repeat(2048)}`,
    "/application", "/admin", "/admin/rewards", "/partners/portal", "/careers", "/portal",
    "/account-deletion", "/app/account", "/app/account/delete", "/app/account?next=/app",
    "/app/preferences", "/app/preferences?mode=onboarding", "/app/preferences/loop",
  ])("refuses external, ambiguous, traversal, loop or non-member destination %s", (path) => {
    expect(memberConsentReturnPath(path)).toBe("/app");
  });
});

describe("pure post-login mapping, not permission to enable runtime", () => {
  it.each(["/app", "/app/referrals", "/app/referrals?from=club"])("maps member destination %s to explicit onboarding only", (path) => {
    expect(memberConsentPostLoginPath(path, true)).toBe(`/app/preferences?mode=onboarding&next=${encodeURIComponent(path)}`);
  });
  it.each(["/app", "/app/referrals", "/app//account", "/partners/portal", "/admin/rewards", "/careers"])("leaves destination %s unchanged when disabled", (path) => {
    expect(memberConsentPostLoginPath(path, false)).toBe(path);
  });
  it.each([
    "/admin", "/admin/rewards", "/partners", "/partners/portal", "/careers", "/portal",
    "/account-deletion", "/app/account", "/app/account/delete", "/app/account?next=/app",
    "/app/preferences", "/app/preferences?mode=onboarding", "/application",
  ])("does not add onboarding to %s", (path) => {
    expect(memberConsentPostLoginPath(path, true)).toBe(path);
  });
  it("applies the destination guard rather than forwarding an encoded escape into onboarding", () => {
    expect(memberConsentPostLoginPath("/app/%2e%2e/admin", true)).toBe("/app/preferences?mode=onboarding&next=%2Fapp");
  });
  it("does not classify a normalised double-slash account/preferences path as onboarding", () => {
    for (const path of ["/app//account", "/app//preferences", "/app//referrals"]) expect(memberConsentPostLoginPath(path, true)).toBe("/app");
  });
});
