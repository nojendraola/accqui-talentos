// Giveaway waitlist entry: the pure validation and normalisation rules shared
// by the client form and the server action. Nothing here touches Supabase or
// env — these are the rules both sides must agree on.

import { describe, expect, it } from "vitest";
import {
  formatInstagramHandle,
  GIVEAWAY_MESSAGES,
  normalizeEmail,
  normalizeInstagramHandle,
  normalizePostcode,
  validateGiveawayEntry,
} from "@/lib/waitlist/giveaway";

describe("normalizeInstagramHandle", () => {
  it("accepts a handle with or without @ and stores it lowercase without @", () => {
    expect(normalizeInstagramHandle("@YourHandle")).toEqual({ ok: true, handle: "yourhandle" });
    expect(normalizeInstagramHandle("yourhandle")).toEqual({ ok: true, handle: "yourhandle" });
    expect(normalizeInstagramHandle("  @ola.k_1  ")).toEqual({ ok: true, handle: "ola.k_1" });
    expect(normalizeInstagramHandle("@@double")).toEqual({ ok: true, handle: "double" });
  });

  it("refuses a profile URL instead of parsing it", () => {
    for (const raw of [
      "https://instagram.com/accqui.ai",
      "instagram.com/accqui.ai",
      "www.instagram.com/accqui.ai/",
      "http://x.com/handle",
      "some/handle",
    ]) {
      expect(normalizeInstagramHandle(raw)).toEqual({ ok: false, reason: "url" });
    }
  });

  it("rejects empty and malformed handles", () => {
    expect(normalizeInstagramHandle("")).toEqual({ ok: false, reason: "empty" });
    expect(normalizeInstagramHandle("   ")).toEqual({ ok: false, reason: "empty" });
    expect(normalizeInstagramHandle("@")).toEqual({ ok: false, reason: "invalid" });
    expect(normalizeInstagramHandle("bad handle")).toEqual({ ok: false, reason: "url" });
    expect(normalizeInstagramHandle("bad!handle")).toEqual({ ok: false, reason: "invalid" });
    expect(normalizeInstagramHandle("a".repeat(31))).toEqual({ ok: false, reason: "invalid" });
    expect(normalizeInstagramHandle("a".repeat(30))).toEqual({ ok: true, handle: "a".repeat(30) });
  });

  it("formats the stored handle for display with a single @", () => {
    expect(formatInstagramHandle("accqui.ai")).toBe("@accqui.ai");
  });
});

describe("normalizePostcode", () => {
  it("accepts UK postcode shapes in any case/spacing and normalises them", () => {
    expect(normalizePostcode("ls1 4ab")).toBe("LS1 4AB");
    expect(normalizePostcode("LS14AB")).toBe("LS1 4AB");
    expect(normalizePostcode("  sw1a 1aa ")).toBe("SW1A 1AA");
    expect(normalizePostcode("EC1A1BB")).toBe("EC1A 1BB");
  });
  it("returns null for anything that is not a postcode", () => {
    for (const raw of ["", "12345", "LS1", "hello", "LS1 4ABC"]) expect(normalizePostcode(raw)).toBeNull();
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Someone@Example.COM ")).toBe("someone@example.com");
    expect(normalizeEmail(undefined)).toBe("");
  });
});

describe("validateGiveawayEntry", () => {
  const good = {
    fullName: "  Priya   Sharma ",
    email: " Priya@Example.com ",
    postcode: " ls1 4ab ",
    address: "  Flat 3, 12 Harbour Street,  Leeds ",
    instagramHandle: " @Priya_S ",
  };

  it("trims and normalises every field on success", () => {
    const v = validateGiveawayEntry(good);
    expect(v).toEqual({
      ok: true,
      entry: {
        fullName: "Priya Sharma",
        email: "priya@example.com",
        postcode: "LS1 4AB",
        address: "Flat 3, 12 Harbour Street, Leeds",
        instagramHandle: "priya_s",
      },
    });
  });

  it("reports one message per invalid field and leaves valid fields alone", () => {
    const v = validateGiveawayEntry({ ...good, fullName: "P", email: "nope", instagramHandle: "" });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.fieldErrors).toEqual({
      fullName: GIVEAWAY_MESSAGES.fullName,
      email: GIVEAWAY_MESSAGES.email,
      instagramHandle: GIVEAWAY_MESSAGES.handleEmpty,
    });
  });

  it("treats every field as required", () => {
    const v = validateGiveawayEntry({});
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(Object.keys(v.fieldErrors).sort()).toEqual(["address", "email", "fullName", "instagramHandle", "postcode"]);
  });

  it("requires a selected address and a real postcode, with their own messages", () => {
    const v = validateGiveawayEntry({ ...good, postcode: "nope", address: "" });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.fieldErrors).toEqual({
      postcode: GIVEAWAY_MESSAGES.postcode,
      address: GIVEAWAY_MESSAGES.address,
    });
  });

  it("names the URL mistake specifically", () => {
    const v = validateGiveawayEntry({ ...good, instagramHandle: "https://instagram.com/priya_s" });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.fieldErrors).toEqual({ instagramHandle: GIVEAWAY_MESSAGES.handleUrl });
  });

  it("caps oversized values with a length message rather than silently truncating", () => {
    const v = validateGiveawayEntry({ ...good, address: "x".repeat(401), fullName: "y".repeat(121) });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.fieldErrors).toEqual({
      fullName: GIVEAWAY_MESSAGES.fullNameLong,
      address: GIVEAWAY_MESSAGES.addressLong,
    });
  });
});
