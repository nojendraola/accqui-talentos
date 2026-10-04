import { describe, expect, it, vi } from "vitest";
import {
  createMemberConsentKey, initialMemberConsentDraft, memberConsentPayload,
  memberConsentSaveInputSchema, memberConsentSnapshotSchema, parseMemberConsentSnapshot,
  type MemberConsentSnapshot,
} from "@/lib/rewards/consent-contract";

// Pure DTO/choice/request tests only. These do not prove authentication,
// receipt persistence, deployed gating, or a hosted browser journey.
const digest = "a".repeat(64);
const key1 = "d5c48a70-8aa8-4ae1-b774-d4957a2660b1";
const key2 = "d5c48a70-8aa8-4ae1-b774-d4957a2660b2";
function snapshot(): MemberConsentSnapshot {
  return {
    status: "available", documentSet: digest,
    documents: [
      { purpose: "terms_acceptance", version: "test-v1", sha256: digest, href: "/terms", title: "Test terms" },
      { purpose: "privacy_acknowledgement", version: "test-v1", sha256: digest, href: "/privacy", title: "Test privacy notice" },
      { purpose: "promotional_email", version: "test-v1", sha256: digest, href: "/legal/marketing", title: "Test promotional email notice" },
    ],
    choices: { termsAccepted: false, privacyAcknowledged: false, marketingEmail: false },
  };
}
const accepted = { termsAccepted: true, privacyAcknowledged: true, marketingEmail: false };

describe("strict Rewards member consent snapshot", () => {
  it("accepts only the complete display DTO without adding identity or clock metadata", () => {
    const input = snapshot();
    const actual = parseMemberConsentSnapshot(input);
    expect(actual).toEqual(input);
    expect(Object.keys(actual!)).toEqual(["status", "documentSet", "documents", "choices"]);
    expect(actual).not.toBe(input);
  });

  it.each(["uid", "memberId", "requestId", "recordedAt", "timestamp", "source", "extra"])("rejects root ownership/unknown field %s", (field) => {
    expect(parseMemberConsentSnapshot({ ...snapshot(), [field]: "untrusted" })).toBeNull();
  });

  it.each(["uid", "requestId", "recordedAt", "decision", "extra"])("rejects document metadata %s", (field) => {
    const input = snapshot();
    Object.assign(input.documents[0], { [field]: "untrusted" });
    expect(parseMemberConsentSnapshot(input)).toBeNull();
  });

  it.each(["memberId", "requestId", "recordedAt", "extra"])("rejects choice metadata %s", (field) => {
    const input = snapshot();
    Object.assign(input.choices, { [field]: "untrusted" });
    expect(parseMemberConsentSnapshot(input)).toBeNull();
  });

  it.each(["unavailable", "pending", "", undefined, null])("rejects status %s", (status) => {
    expect(parseMemberConsentSnapshot({ ...snapshot(), status })).toBeNull();
  });

  it.each(["A".repeat(64), "a".repeat(63), "a".repeat(65), "g".repeat(64), `${"a".repeat(63)}\n`, 123, null])("rejects invalid documentSet %s", (documentSet) => {
    expect(parseMemberConsentSnapshot({ ...snapshot(), documentSet })).toBeNull();
  });

  it.each(["termsAccepted", "privacyAcknowledged", "marketingEmail"] as const)("does not coerce %s", (field) => {
    for (const value of ["true", "false", 0, 1, null, undefined]) {
      const input = snapshot();
      Object.assign(input.choices, { [field]: value });
      expect(parseMemberConsentSnapshot(input)).toBeNull();
    }
  });

  it("requires one of each purpose, not three copies or a partial set", () => {
    const input = snapshot();
    input.documents[2] = input.documents[0];
    expect(parseMemberConsentSnapshot(input)).toBeNull();
    expect(parseMemberConsentSnapshot({ ...snapshot(), documents: snapshot().documents.slice(0, 2) })).toBeNull();
    expect(parseMemberConsentSnapshot({ ...snapshot(), documents: [...snapshot().documents, snapshot().documents[0]] })).toBeNull();
  });

  it.each(["/privacy", "/terms/", "/terms?x=1", "/terms#x", "//example.test/terms", "https://example.test/terms", "/%74erms", "javascript:alert(1)"])("rejects noncanonical or wrong-purpose Terms href %s", (href) => {
    const input = snapshot();
    Object.assign(input.documents[0], { href });
    expect(parseMemberConsentSnapshot(input)).toBeNull();
  });

  it.each([[1, "/terms"], [2, "/privacy"], [2, "/legal/marketing/"]])("binds purpose href at index %s", (index, href) => {
    const input = snapshot();
    Object.assign(input.documents[Number(index)], { href });
    expect(parseMemberConsentSnapshot(input)).toBeNull();
  });

  it.each(["title", "version", "sha256"])("requires bounded document %s", (field) => {
    for (const value of ["", " untrimmed", "untrimmed ", "line\nbreak", "nul\0", "x".repeat(121), null]) {
      const input = snapshot();
      Object.assign(input.documents[0], { [field]: value });
      expect(parseMemberConsentSnapshot(input)).toBeNull();
    }
  });

  it("preserves manifest display titles and versions without guessing approval", () => {
    const input = snapshot();
    input.documents[0].title = "Reviewed test title";
    input.documents[0].version = "revision-2";
    expect(parseMemberConsentSnapshot(input)?.documents[0]).toEqual(input.documents[0]);
  });

  it("rejects hidden fields, symbols, inherited objects and array metadata", () => {
    const hidden = snapshot();
    Object.defineProperty(hidden, "uid", { value: "not display data" });
    const symbol = snapshot();
    Object.assign(symbol, { [Symbol("uid")]: "not display data" });
    const arrayMetadata = snapshot();
    Object.assign(arrayMetadata.documents, { uid: "not display data" });
    for (const input of [hidden, symbol, arrayMetadata, Object.create(snapshot()), new Date(), [], null]) {
      expect(parseMemberConsentSnapshot(input)).toBeNull();
    }
  });

  it("rejects accessors without reading them, and cyclic input safely", () => {
    const getter = vi.fn(() => "not display data");
    const input = snapshot();
    Object.defineProperty(input, "uid", { enumerable: true, get: getter });
    expect(parseMemberConsentSnapshot(input)).toBeNull();
    expect(getter).not.toHaveBeenCalled();
    const cyclic = snapshot();
    Object.assign(cyclic, { extra: cyclic });
    expect(parseMemberConsentSnapshot(cyclic)).toBeNull();
  });

  it("offers a strict schema for the parent gateway as well as null parsing", () => {
    expect(memberConsentSnapshotSchema.safeParse(snapshot()).success).toBe(true);
    expect(memberConsentSnapshotSchema.safeParse({ ...snapshot(), uid: "extra" }).success).toBe(false);
  });
});

describe("explicit choices and bounded save contract", () => {
  it("starts new onboarding entirely unticked, including previously accepted documents", () => {
    const input = snapshot();
    input.choices = { ...accepted, marketingEmail: false };
    expect(initialMemberConsentDraft("onboarding", input)).toEqual({
      choices: { termsAccepted: false, privacyAcknowledged: false, marketingEmail: false },
      marketingDecisionRequired: false, marketingDecisionMade: false,
    });
  });

  it("does not let unticked onboarding silently withdraw an existing grant", () => {
    const input = snapshot();
    input.choices.marketingEmail = true;
    expect(initialMemberConsentDraft("onboarding", input)).toEqual({
      choices: { termsAccepted: false, privacyAcknowledged: false, marketingEmail: false },
      marketingDecisionRequired: true, marketingDecisionMade: false,
    });
    expect(input.choices.marketingEmail).toBe(true);
  });

  it.each([true, false])("shows saved marketing %s in preferences, not a new prechecked grant", (marketingEmail) => {
    const input = snapshot();
    input.choices.marketingEmail = marketingEmail;
    expect(initialMemberConsentDraft("preferences", input).choices).toEqual(input.choices);
  });

  it.each([true, false])("permits onboarding with optional marketing %s", (marketingEmail) => {
    expect(memberConsentSaveInputSchema.safeParse({ ...memberConsentPayload("onboarding", digest, { ...accepted, marketingEmail }), idempotencyKey: key1 }).success).toBe(true);
  });

  it.each(["termsAccepted", "privacyAcknowledged"] as const)("requires explicit onboarding %s", (field) => {
    expect(memberConsentSaveInputSchema.safeParse({ ...memberConsentPayload("onboarding", digest, { ...accepted, [field]: false }), idempotencyKey: key1 }).success).toBe(false);
  });

  it("preferences projects only marketing, regardless of previously accepted documents", () => {
    expect(memberConsentPayload("preferences", digest, accepted)).toEqual({ mode: "preferences", documentSet: digest, choices: { marketingEmail: false } });
    expect(memberConsentSaveInputSchema.safeParse({ ...memberConsentPayload("preferences", digest, accepted), idempotencyKey: key1 }).success).toBe(true);
    expect(memberConsentSaveInputSchema.safeParse({ mode: "preferences", documentSet: digest, idempotencyKey: key1, choices: accepted }).success).toBe(false);
  });

  it.each(["uid", "requestId", "recordedAt", "source", "documents", "next"])("refuses browser save field %s", (field) => {
    expect(memberConsentSaveInputSchema.safeParse({ ...memberConsentPayload("onboarding", digest, accepted), idempotencyKey: key1, [field]: "extra" }).success).toBe(false);
  });

  it.each(["", "not-a-uuid", null])("refuses invalid idempotency key %s", (idempotencyKey) => {
    expect(memberConsentSaveInputSchema.safeParse({ ...memberConsentPayload("onboarding", digest, accepted), idempotencyKey }).success).toBe(false);
  });

  it("reuses a key across unchanged retries/unknown outcomes without generating another", () => {
    const uuid = vi.fn(() => key1);
    const key = createMemberConsentKey(uuid);
    expect(key("onboarding", digest, accepted)).toBe(key1);
    expect(key("onboarding", digest, { ...accepted })).toBe(key1);
    expect(uuid).toHaveBeenCalledTimes(1);
  });

  it.each(["choice", "documentSet", "mode"])("changes the key when payload %s changes", (field) => {
    const uuid = vi.fn().mockReturnValueOnce(key1).mockReturnValueOnce(key2);
    const key = createMemberConsentKey(uuid);
    expect(key("onboarding", digest, accepted)).toBe(key1);
    expect(key(field === "mode" ? "preferences" : "onboarding", field === "documentSet" ? "b".repeat(64) : digest, field === "choice" ? { ...accepted, marketingEmail: true } : accepted)).toBe(key2);
    expect(uuid).toHaveBeenCalledTimes(2);
  });

  it("does not rotate preferences keys for irrelevant Terms/Privacy state", () => {
    const uuid = vi.fn(() => key1);
    const key = createMemberConsentKey(uuid);
    expect(key("preferences", digest, accepted)).toBe(key1);
    expect(key("preferences", digest, { ...accepted, termsAccepted: false, privacyAcknowledged: false })).toBe(key1);
    expect(uuid).toHaveBeenCalledTimes(1);
  });

  it("fails closed when secure key creation is unavailable or malformed", () => {
    expect(() => createMemberConsentKey(() => "not-a-uuid")("onboarding", digest, accepted)).toThrow("Consent request unavailable.");
    expect(() => createMemberConsentKey(() => { throw new Error("unavailable"); })("onboarding", digest, accepted)).toThrow();
  });
});
