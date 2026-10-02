import { describe, expect, it } from "vitest";
import { createMarketingUnsubscribeUrl, readMarketingUnsubscribeToken } from "@/lib/messaging/marketing-unsubscribe";
import { marketingSurface, messagingPurpose } from "@/lib/messaging/marketing-contract";
import { EMAIL_TEMPLATES } from "@/lib/email/templates";

const env = { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: "https://rewards.example.test",
  REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 37).toString("base64url") };
const now = Date.now();
const token = () => new URL(createMarketingUnsubscribeUrl("Synthetic@Example.test", env, now)).searchParams.get("token")!;

describe("Rewards marketing signed opaque capability (no credentials or storage)", () => {
  it("round trips only normalized recipient, with no plaintext or base64 email in the link", () => {
    const value = token();
    expect(readMarketingUnsubscribeToken(value, env, now)).toBe("synthetic@example.test");
    expect(value).not.toContain("synthetic");
    expect(value).not.toContain(Buffer.from("synthetic@example.test").toString("base64url"));
    expect(token()).not.toBe(value);
  });
  it.each([1, 2, 3, 4])("rejects changed capability component %s without leaking payload/key", (index) => {
    const parts = token().split(".");
    parts[index] = `${parts[index]![0] === "A" ? "B" : "A"}${parts[index]!.slice(1)}`;
    let error: unknown;
    try { readMarketingUnsubscribeToken(parts.join("."), env, now); } catch (caught) { error = caught; }
    expect(String(error)).toBe("MarketingBoundaryError: Email preferences could not be confirmed.");
    expect(error).not.toHaveProperty("cause");
  });
  it("refuses expired tokens, wrong audience, wrong key and legacy authority", () => {
    const value = token();
    for (const changed of [
      { ...env, REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: "https://other.example.test" },
      { ...env, REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 38).toString("base64url") },
      { ...env, ACCQUI_PRODUCT_SURFACE: "careers" },
    ]) expect(() => readMarketingUnsubscribeToken(value, changed, now)).toThrow("could not be confirmed");
    expect(() => readMarketingUnsubscribeToken(value, env, now + 365 * 86400 * 1000)).toThrow();
  });
  it.each(["", "http://rewards.example.test", "https://rewards.example.test:444", "https://rewards.example.test/path", "https://rewards.example.test/"])("refuses noncanonical origin %s", (origin) => {
    expect(() => createMarketingUnsubscribeUrl("synthetic@example.test", { ...env, REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: origin })).toThrow();
  });
  it.each(["", "a", " ", "x\r\n@example.test", "a@b"])("refuses invalid recipient %s", (email) => {
    expect(() => createMarketingUnsubscribeUrl(email, env)).toThrow();
  });
  it("defaults legacy without silently falling back from mismatched Rewards configuration", () => {
    expect(marketingSurface({})).toBe("legacy");
    expect(marketingSurface({ ACCQUI_PRODUCT_SURFACE: "careers" })).toBe("legacy");
    expect(marketingSurface({ ACCQUI_PRODUCT_SURFACE: "rewards" })).toBe("invalid");
    expect(marketingSurface({ NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_PRODUCT_SURFACE: "careers" })).toBe("invalid");
    for (const surface of ["REWARDS", " rewards "]) {
      expect(marketingSurface({ ACCQUI_PRODUCT_SURFACE: surface, NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: surface })).toBe("invalid");
    }
  });
  it("classifies only explicit server template keys, never caller consent flags", () => {
    expect(messagingPurpose("events-tickets")).toBe("essential");
    expect(messagingPurpose("password-reset")).toBe("essential");
    expect(messagingPurpose("heard-edition")).toBe("marketing");
    expect(messagingPurpose("unknown-future-promotional-template")).toBe("unreviewed");
    expect(messagingPurpose("restart-london-invite")).toBe("unreviewed");
  });
  it("pins the classification of every current template; new keys require review", () => {
    const essential = ["application-received", "interview-invite", "interview-confirmed", "interview-cancelled",
      "magic-link", "password-reset", "verify-email", "candidate-feedback", "otp-code", "admin-invite",
      "welcome-temp-password", "renting-review-thanks", "story-thanks", "events-tickets", "offer-vouchers",
      "application-not-selected", "application-waitlisted", "record-created", "application-follow-up", "application-status-update"];
    const marketing = ["heard-edition", "beta-invite"];
    const unreviewed = ["waitlist-welcome", "feedback-request", "restart-london-invite"];
    expect(Object.keys(EMAIL_TEMPLATES).sort()).toEqual([...essential, ...marketing, ...unreviewed].sort());
    for (const key of essential) expect(messagingPurpose(key)).toBe("essential");
    for (const key of marketing) expect(messagingPurpose(key)).toBe("marketing");
    for (const key of unreviewed) expect(messagingPurpose(key)).toBe("unreviewed");
    for (const key of ["constructor", "__proto__", "future-message"]) expect(messagingPurpose(key)).toBe("unreviewed");
  });
});
