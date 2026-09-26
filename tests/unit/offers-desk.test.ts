import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getTemplate } from "@/lib/email/templates";
import { DESK_OFFERS, VOUCHER_RULES, VOUCHER_VALID_UNTIL, findDeskOffer, offerSlug } from "@/lib/offers-desk/catalogue";
import { VOUCHER_ALPHABET, VOUCHER_CODE_PATTERN, voucherCode } from "@/lib/offers-desk/codes";
import { parseOffers, parseRecipient, parseSubmissionKey, parseUuid } from "@/lib/offers-desk/validation";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";

const form = (entries: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) for (const item of [value].flat()) data.append(key, item);
  return data;
};

describe("offers desk catalogue", () => {
  it("offers every showcase offer exactly once, with a stable unique key", () => {
    const expected = LEEDS_PARTNER_SHOWCASE.reduce((sum, partner) => sum + partner.offers.length, 0);
    expect(DESK_OFFERS).toHaveLength(expected);
    expect(new Set(DESK_OFFERS.map((offer) => offer.key)).size).toBe(expected);
    expect(findDeskOffer("uyare:25pc-off")?.partnerName).toBe("UYARE");
    expect(offerSlug("2 cocktails for £14")).toBe("2-cocktails-for-gbp14");
  });

  it("writes the full terms onto every offer, including its limit and validity", () => {
    for (const offer of DESK_OFFERS) {
      expect(offer.terms).toContain("Valid until 26 October 2026.");
      expect(offer.terms).toContain(VOUCHER_RULES);
      if (offer.limit) expect(offer.terms).toContain(`Limited to ${offer.limit.toLocaleString("en-GB")} people.`);
    }
    expect(findDeskOffer("habibi:20pc-off-when-you-spend-over-gbp50")?.terms).toMatch(/^Monday to Thursday, 5pm to 10pm\./);
    expect(VOUCHER_VALID_UNTIL).toBe("2026-10-26");
  });
});

describe("voucher codes", () => {
  it("are ACV- plus six characters nobody can misread", () => {
    for (let i = 0; i < 200; i += 1) expect(voucherCode()).toMatch(VOUCHER_CODE_PATTERN);
    expect(VOUCHER_ALPHABET).not.toMatch(/[01IO]/);
    let n = 0;
    expect(voucherCode(() => n++ % VOUCHER_ALPHABET.length)).toBe("ACV-234567");
  });
});

describe("desk form validation", () => {
  it("accepts a person with no details at all", () => {
    expect(parseRecipient(form({}))).toEqual({ ok: true, value: { spunWheel: false, gaveFeedback: false, emailConsent: false, marketingConsent: false } });
  });

  it("tidies and bounds what staff type", () => {
    const parsed = parseRecipient(form({ fullName: "  Ola   N ", email: " Ola@Example.COM ", phone: "07700 900123", spunWheel: "on", emailConsent: "on" }));
    expect(parsed).toEqual({ ok: true, value: { fullName: "Ola N", email: "ola@example.com", phone: "07700 900123", spunWheel: true, gaveFeedback: false, emailConsent: true, marketingConsent: false } });
    expect(parseRecipient(form({ email: "not-an-email" })).ok).toBe(false);
    expect(parseRecipient(form({ phone: "call me" })).ok).toBe(false);
    expect(parseRecipient(form({ fullName: "x".repeat(201) })).ok).toBe(false);
  });

  it("never lets the email agreement stand without an address", () => {
    expect(parseRecipient(form({ emailConsent: "on" }))).toEqual({ ok: false, error: "Add an email address, or untick the email agreement." });
  });

  it("requires at least one known offer and ignores repeats", () => {
    expect(parseOffers(form({})).ok).toBe(false);
    expect(parseOffers(form({ offer: "not-an-offer" })).ok).toBe(false);
    const parsed = parseOffers(form({ offer: ["uyare:25pc-off", "uyare:25pc-off", "the-med:10pc-off-the-whole-menu"] }));
    expect(parsed.ok && parsed.value.map((offer) => offer.key)).toEqual(["uyare:25pc-off", "the-med:10pc-off-the-whole-menu"]);
  });

  it("accepts only well-formed submission keys and ids", () => {
    expect(parseSubmissionKey(form({ submissionKey: "1b4e28ba-2fa1-11d2-883f-0016d3cca427" })).ok).toBe(true);
    expect(parseSubmissionKey(form({ submissionKey: "x" })).ok).toBe(false);
    expect(parseUuid(form({ id: "1B4E28BA-2FA1-11D2-883F-0016D3CCA427" }), "id")).toEqual({ ok: true, value: "1b4e28ba-2fa1-11d2-883f-0016d3cca427" });
    expect(parseUuid(form({ id: "1; drop table" }), "id").ok).toBe(false);
  });
});

describe("voucher email", () => {
  const template = getTemplate("offer-vouchers");
  const pass = { code: "ACV-7K3P2Q", partnerName: "UYARE", offerTitle: "25% off", validUntil: "26 October 2026", where: "UYARE, Victoria Gate, Leeds LS2 7AU", terms: "Sunday to Thursday.", website: "https://uyare.co.uk/" };

  it("names the offer for one voucher and counts several", () => {
    expect(template.render({ vouchers: [pass] }).subject).toBe("You've won: 25% off at UYARE");
    expect(template.render({ vouchers: [pass, { ...pass, code: "ACV-8L4R3S" }] }).subject).toBe("You've won 2 Accqui partner offers");
  });

  it("shows each boarding pass and how to find it in Rent Rewards", () => {
    const rendered = template.render({ recipientName: "Ola", recipientEmail: "ola@example.com", vouchers: [pass], portalUrl: "https://accqui.com/app", retentionNote: "We keep your details until 26 November 2026." });
    for (const part of ["ACV-7K3P2Q", "UYARE", "25% off", "26 October 2026", "FIRST CLASS", "BOARDING PASS", "https://accqui.com/app", "ola@example.com", "26 November 2026"]) {
      expect(rendered.html).toContain(part);
    }
    expect(rendered.text).toContain("Voucher no. ACV-7K3P2Q");
    expect(rendered.text).toContain("with ola@example.com");
  });

  it("escapes what staff typed and drops anything that is not a real voucher", () => {
    const rendered = template.render({ recipientName: "<script>alert(1)</script>", vouchers: [pass, { ...pass, code: "<b>nope</b>" }] });
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).not.toContain("nope");
  });
});

describe("offers desk migration", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20260926120000_offers_desk.sql"), "utf8");

  it("keeps attendees' details server-only", () => {
    for (const table of ["offers_desk_staff", "offer_recipients", "offer_vouchers"]) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`);
    }
    expect(sql).toMatch(/revoke all on public\.offers_desk_staff, public\.offer_recipients, public\.offer_vouchers from public, anon, authenticated;/);
    expect(sql).not.toMatch(/create policy/i);
    expect(sql).not.toMatch(/grant [^;]* to (anon|authenticated)/i);
  });

  it("enforces limits and one offer per person in the database", () => {
    expect(sql).toContain("pg_advisory_xact_lock(hashtext('offer_vouchers:' || (item->>'offer_key')))");
    expect(sql).toContain("offers_desk_limit_reached");
    expect(sql).toMatch(/create unique index offer_vouchers_one_per_person_idx\s+on public\.offer_vouchers \(recipient_id, offer_key\) where status <> 'void';/);
    expect(sql).toContain("submission_key text not null unique");
    expect(sql).toMatch(/^begin;$/m);
    expect(sql).toMatch(/^commit;$/m);
  });
});
