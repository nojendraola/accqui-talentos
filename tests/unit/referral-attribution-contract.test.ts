import { describe, expect, it } from "vitest";
import {
  isReferralAttributionEnabled,
  parseReferralClaimForm,
  referralAttributionPath,
  referralAttributionShareHref,
  referralAttributionSignInHref,
  referralClaimBodySchema,
  referralClaimInputSchema,
  referralClaimResultSchema,
  referralCodeSchema,
  referralSummarySchema,
  REFERRAL_CODE_HTML_PATTERN,
} from "@/lib/rewards/referral-attribution-contract";
import { safeNext } from "@/lib/auth/safe-next";

const code = `ref_${"A".repeat(43)}`;
const key = "22eaa74d-d73b-4fcd-98e8-b74e52b5d815";
const summary = { code, invitedCount: 3, verifiedCount: 2, honouredCount: 1 };

describe("referral attribution's pure contract", () => {
  it.each([undefined, "", "false", "TRUE", "1", " true", "true "])("defaults off for %s", (value) => {
    expect(isReferralAttributionEnabled(value)).toBe(false);
  });
  it("enables only exact true", () => expect(isReferralAttributionEnabled("true")).toBe(true));

  it("accepts the backend's opaque URL-safe code without changing case", () => {
    expect(referralCodeSchema.parse("ref_aB0-__" + "x".repeat(37))).toBe("ref_aB0-__" + "x".repeat(37));
    expect(referralCodeSchema.parse(code)).toHaveLength(47);
    const htmlPattern = new RegExp(`^${REFERRAL_CODE_HTML_PATTERN}$`, "v");
    expect(htmlPattern.test("ref_aB0-__" + "x".repeat(37))).toBe(true);
    expect(htmlPattern.test(code.slice(1))).toBe(false);
  });
  it.each(["a".repeat(17), "a".repeat(47), "a".repeat(129), "ref_" + "A".repeat(42), "ref_" + "A".repeat(44), code.replace("ref_", "REF_"), ` ${code}`, `${code} `, `${code}/x`, `${code}?x=1`, `${code}\n`, "é".repeat(47), [code], null])("rejects malformed/ambiguous codes: %j", (value) => {
    expect(referralCodeSchema.safeParse(value).success).toBe(false);
  });

  it("accepts only the member's own code and aggregate counts", () => {
    expect(referralSummarySchema.parse(summary)).toEqual(summary);
    expect(referralSummarySchema.safeParse({ ...summary, memberId: key }).success).toBe(false);
    expect(referralSummarySchema.safeParse({ ...summary, email: "synthetic@example.test" }).success).toBe(false);
  });
  it.each([-1, 0.5, "1", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null])("rejects unsafe/coerced aggregate counts: %s", (value) => {
    for (const field of ["invitedCount", "verifiedCount", "honouredCount"]) {
      expect(referralSummarySchema.safeParse({ ...summary, [field]: value }).success).toBe(false);
    }
  });

  it("keeps identity, UUID header and reward fields out of the API body", () => {
    expect(referralClaimBodySchema.parse({ code })).toEqual({ code });
    for (const extra of [{ memberId: key }, { email: "synthetic@example.test" }, { points: 100 }, { idempotencyKey: key }]) {
      expect(referralClaimBodySchema.safeParse({ code, ...extra }).success).toBe(false);
    }
    expect(referralClaimInputSchema.parse({ code, idempotencyKey: key })).toEqual({ code, idempotencyKey: key });
    expect(referralClaimInputSchema.safeParse({ code, idempotencyKey: "not-a-uuid" }).success).toBe(false);
  });
  it("accepts only the two attribution outcomes, never a reward payload", () => {
    expect(referralClaimResultSchema.parse({ status: "attributed" })).toEqual({ status: "attributed" });
    expect(referralClaimResultSchema.parse({ status: "already_attributed" })).toEqual({ status: "already_attributed" });
    expect(referralClaimResultSchema.safeParse({ status: "attributed", pointsAwarded: 0 }).success).toBe(false);
    expect(referralClaimResultSchema.safeParse({ status: "rewarded" }).success).toBe(false);
  });

  it("preserves only a validated code through a local sign-in return path", () => {
    const path = `/app/referrals?ref=${code}`;
    expect(referralAttributionPath(code)).toBe(path);
    const signin = new URL(referralAttributionSignInHref(code), "https://rewards.example.test");
    expect(signin.pathname).toBe("/auth/signin");
    expect(signin.searchParams.get("next")).toBe(path);
    expect(signin.searchParams.get("reauth")).toBe("1");
    for (const invalid of [[code, code], "https://evil.example", `${code}&next=//evil.example`]) {
      expect(referralAttributionPath(invalid)).toBe("/app/referrals");
    }
  });

  it("shares through auth without forcing reauthentication and preserves exact next", () => {
    const mixedCode = "ref_aB0-__" + "x".repeat(37);
    const signin = new URL(referralAttributionShareHref(mixedCode), "https://rewards.example.test");
    expect(signin.pathname).toBe("/auth/signin");
    expect([...signin.searchParams.keys()]).toEqual(["next"]);
    expect(signin.searchParams.has("reauth")).toBe(false);
    const next = safeNext(signin.searchParams.get("next"), signin.origin, "/app");
    expect(next).toBe(`/app/referrals?ref=${mixedCode}`);
    expect(referralAttributionPath(mixedCode)).toBe(next);
    expect(new URL(referralAttributionSignInHref(mixedCode), signin.origin).searchParams.get("reauth")).toBe("1");
  });
  it("does not place malformed codes, injected destinations or extra fields into a share URL", () => {
    for (const raw of [[code, code], `${code}&email=must-not-forward`, `${code}#fragment`, "https://evil.example", "short"]) {
      const signin = new URL(referralAttributionShareHref(raw), "https://rewards.example.test");
      expect(signin.searchParams.get("next")).toBe("/app/referrals");
      expect(signin.href).not.toMatch(/must-not-forward|evil\.example|fragment/);
      expect([...signin.searchParams.keys()]).toEqual(["next"]);
    }
  });

  it("rejects duplicate, unknown and file fields but accepts React's action metadata", () => {
    const form = new FormData();
    form.set("code", code); form.set("idempotencyKey", key); form.set("$ACTION_REF_0", "");
    expect(parseReferralClaimForm(form)).toEqual({ code, idempotencyKey: key });
    form.append("code", code);
    expect(parseReferralClaimForm(form)).toBeNull();
    form.delete("code"); form.set("code", code); form.set("memberId", key);
    expect(parseReferralClaimForm(form)).toBeNull();
    form.delete("memberId"); form.set("code", new Blob([code]), "code.txt");
    expect(parseReferralClaimForm(form)).toBeNull();
  });
  it("fails closed for non-FormData action arguments", () => {
    for (const value of [null, undefined, "code", { code, idempotencyKey: key }]) {
      expect(parseReferralClaimForm(value)).toBeNull();
    }
  });
});
