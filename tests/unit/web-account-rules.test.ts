import { describe, expect, it } from "vitest";
import { emailActionLink, googleAccountDecision, isOobCode, isRegistryUid, toolkitVerdict } from "@/lib/auth/web-account-rules";

const UID = "1696cb49-0077-4ad1-8e67-3bfa2b0810b8";

describe("registry invariant", () => {
  it("accepts only UUID UIDs, which can exist in Supabase auth.users", () => {
    expect(isRegistryUid(UID)).toBe(true);
    expect(isRegistryUid(UID.toUpperCase())).toBe(true);
    for (const bad of ["kQ3v9xX1aBcDeFgHiJkLmNoPqRs2", "", "1696cb49-0077-4ad1-8e67", `${UID}x`, null, 42]) {
      expect(isRegistryUid(bad)).toBe(false);
    }
  });
});

describe("Google account decision", () => {
  const base = { googleSubject: "google-sub-1", googleEmailVerified: true };

  it("signs in the account already linked to this Google identity", () => {
    expect(googleAccountDecision({ ...base, linkedAccountUid: UID })).toEqual({ action: "sign-in", uid: UID });
  });

  it("links a Google-verified email to the existing account with that email", () => {
    expect(googleAccountDecision({ ...base, emailAccount: { uid: UID } })).toEqual({ action: "link", uid: UID });
    expect(googleAccountDecision({ ...base, emailAccount: { uid: UID, linkedGoogleSubject: "google-sub-1" } })).toEqual({ action: "link", uid: UID });
  });

  it("never links an unverified Google email, or an account tied to another Google identity", () => {
    expect(googleAccountDecision({ ...base, googleEmailVerified: false, emailAccount: { uid: UID } })).toEqual({ action: "refuse", reason: "unverified-email" });
    expect(googleAccountDecision({ ...base, googleEmailVerified: false })).toEqual({ action: "refuse", reason: "unverified-email" });
    expect(googleAccountDecision({ ...base, emailAccount: { uid: UID, linkedGoogleSubject: "someone-else" } })).toEqual({ action: "refuse", reason: "other-google-account" });
  });

  it("creates a new registry account when nothing matches", () => {
    expect(googleAccountDecision(base)).toEqual({ action: "create" });
  });

  it("refuses any account whose UID breaks the registry invariant", () => {
    expect(googleAccountDecision({ ...base, linkedAccountUid: "random-firebase-uid" })).toEqual({ action: "refuse", reason: "not-a-registry-account" });
    expect(googleAccountDecision({ ...base, emailAccount: { uid: "random-firebase-uid" } })).toEqual({ action: "refuse", reason: "not-a-registry-account" });
  });
});

describe("Identity Toolkit errors", () => {
  it("tells people only what they can act on", () => {
    expect(toolkitVerdict("INVALID_LOGIN_CREDENTIALS")).toBe("credentials");
    expect(toolkitVerdict("EMAIL_NOT_FOUND")).toBe("credentials");
    expect(toolkitVerdict("WEAK_PASSWORD : Password should be at least 6 characters")).toBe("weak-password");
    expect(toolkitVerdict("EXPIRED_OOB_CODE")).toBe("expired-code");
    expect(toolkitVerdict("TOO_MANY_ATTEMPTS_TRY_LATER : Access disabled")).toBe("rate-limited");
    expect(toolkitVerdict("USER_DISABLED")).toBe("disabled");
    expect(toolkitVerdict("SOMETHING_NEW")).toBe("unavailable");
    expect(toolkitVerdict(undefined)).toBe("unavailable");
  });
});

describe("email action links", () => {
  const generated = (mode: string, code = "AbCdEf0123456789_-xyz") =>
    `https://accqui-rewards-production.firebaseapp.com/__/auth/action?mode=${mode}&oobCode=${code}&apiKey=AIzaSECRET&tenantId=Accqui-Web-kh3gz&lang=en`;

  it("points at our own page, with the one-time code in the fragment and no API key", () => {
    const link = emailActionLink(generated("resetPassword"), "resetPassword", "https://accqui.com/anything");
    expect(link).toBe("https://accqui.com/auth/reset#oobCode=AbCdEf0123456789_-xyz");
    expect(link).not.toContain("apiKey");
    expect(link).not.toContain("?");
    expect(emailActionLink(generated("verifyEmail"), "verifyEmail", "https://accqui.com")).toBe("https://accqui.com/auth/verify-email#oobCode=AbCdEf0123456789_-xyz");
  });

  it("refuses a link for another mode, a malformed code or junk", () => {
    expect(emailActionLink(generated("verifyEmail"), "resetPassword", "https://accqui.com")).toBeNull();
    expect(emailActionLink(generated("resetPassword", "short"), "resetPassword", "https://accqui.com")).toBeNull();
    expect(emailActionLink(generated("resetPassword", "has%20space-0123456789"), "resetPassword", "https://accqui.com")).toBeNull();
    expect(emailActionLink("not a url", "resetPassword", "https://accqui.com")).toBeNull();
    expect(isOobCode("AbCdEf0123456789_-xyz")).toBe(true);
    expect(isOobCode("<script>")).toBe(false);
  });
});
