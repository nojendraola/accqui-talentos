import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getTemplate } from "@/lib/email/templates";
import { DESK_OFFERS, DESK_RETENTION_MONTHS, VOUCHER_RULES, VOUCHER_VALID_UNTIL, findDeskOffer, findDeskPartner, offerSlug, passDetails } from "@/lib/offers-desk/catalogue";
import { VOUCHER_ALPHABET, VOUCHER_CODE_PATTERN, voucherCode } from "@/lib/offers-desk/codes";
import { duplicateIds, normalisePhone, sameContact } from "@/lib/offers-desk/contact";
import { voucherEmailKey } from "@/lib/offers-desk/email-key";
import { countByOffer, summariseVouchers } from "@/lib/offers-desk/stats";
import { parseContact, parseFlags, parseOffers, parseRecipient, parseResendKey, parseSubmissionKey, parseUuid } from "@/lib/offers-desk/validation";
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

  it("gives Indian Kirana's food discount and free paan as two separate offers", () => {
    expect(DESK_OFFERS.filter((offer) => offer.partnerId === "indian-kirana").map((offer) => [offer.key, offer.title])).toEqual([
      ["indian-kirana:20pc-off-food", "20% off food"],
      ["indian-kirana:free-paan", "Free paan"],
    ]);
    expect(findDeskOffer("indian-kirana:20pc-off-food-plus-a-free-paan")).toBeUndefined();
  });

  it("still finds where to use a voucher by partner once its offer has been split or renamed", () => {
    expect(findDeskPartner("indian-kirana")).toMatchObject({ name: "Indian Kirana", where: "Indian Kirana, 234 Cardigan Road, Burley, Leeds LS6 1QL" });
    expect(findDeskPartner("uyare")).toEqual({
      id: "uyare", name: "UYARE", where: "UYARE, Victoria Gate, 3rd Floor, George Street, Leeds LS2 7AU",
      website: "https://uyare.co.uk/", logo: { src: "/partner-logos/uyare.png", width: 183, height: 84 },
    });
    expect(findDeskPartner("not-a-partner")).toBeUndefined();
  });

  it("gives Indian Tiffin Room's pilot as two vouchers with its hours and exclusions in the terms", () => {
    const offers = DESK_OFFERS.filter((offer) => offer.partnerId === "indian-tiffin-room");
    expect(offers.map((offer) => [offer.key, offer.limit])).toEqual([
      ["indian-tiffin-room:gbp12-off-your-first-visit", 100],
      ["indian-tiffin-room:gbp8-off-your-return-visit", 100],
    ]);
    for (const offer of offers) {
      expect(offer.terms).toMatch(/^Monday to Friday, 12pm to 5pm\. Minimum spend £30\. Food only, dine-in only: not drinks, takeaway or delivery\. Not with any other discount or promotion\. Limited to 100 people\./);
    }
  });

  it("shows an offer's days and conditions on the pass only while they match the voucher's saved terms", () => {
    const key = "indian-tiffin-room:gbp12-off-your-first-visit";
    const expected = { when: "Monday to Friday, 12pm to 5pm", conditions: findDeskOffer(key)!.conditions };
    expect(passDetails(key)).toEqual(expected);
    expect(passDetails(key, findDeskOffer(key)!.terms)).toEqual(expected);
    expect(passDetails(key, "Terms as they were when this voucher was given.")).toBeUndefined();
    expect(passDetails("hyde-park-cafe:free-coffee")).toEqual({ conditions: "The business confirms how it is claimed." });
    expect(passDetails("indian-kirana:20pc-off-food-plus-a-free-paan")).toBeUndefined();
  });

  it("keeps people's details for 12 months", () => {
    expect(DESK_RETENTION_MONTHS).toBe(12);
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
  const logo = { url: "https://accqui.com/partner-logos/uyare.png", width: 183, height: 84 };

  it("names the offer for one voucher and counts several", () => {
    expect(template.render({ vouchers: [pass] }).subject).toBe("You've won: 25% off at UYARE");
    expect(template.render({ vouchers: [pass, { ...pass, code: "ACV-8L4R3S" }] }).subject).toBe("You've won 2 Accqui partner offers");
  });

  it("shows each voucher and how to find it in Rent Rewards without flight-style labels", () => {
    const rendered = template.render({ recipientName: "Ola", recipientEmail: "ola@example.com", vouchers: [pass], portalUrl: "https://accqui.com/app", retentionNote: "We keep your details for 12 months from the day you gave them to us." });
    for (const part of ["ACV-7K3P2Q", "UYARE", "25% off", "26 October 2026", "Voucher code", "View my vouchers", "https://accqui.com/app", "ola@example.com", "for 12 months"]) {
      expect(rendered.html).toContain(part);
    }
    expect(rendered.text).toContain("Voucher no. ACV-7K3P2Q");
    expect(rendered.text).toContain("with ola@example.com");
    expect(rendered.html).not.toMatch(/FIRST CLASS|BOARDING PASS|PARTNER BRAND/);
  });

  it("puts Accqui's logo at the top of every pass, in place of the plain-text name", () => {
    const { html } = template.render({ vouchers: [pass, { ...pass, code: "ACV-8L4R3S" }] });
    expect(html.match(/<img src="https:\/\/accqui\.com\/accqui-logo-email-on-white\.png" alt="Accqui" width="112" height="35"/g)).toHaveLength(2);
    expect(html).not.toContain(">Accqui</td>");
  });

  it("shows the partner's logo, sized for Outlook, beside the partner's name", () => {
    const { html } = template.render({ vouchers: [{ ...pass, logo }, { ...pass, code: "ACV-8L4R3S", partnerName: "The Med", logo: { url: "https://accqui.com/partner-logos/the-med.png", width: 240, height: 240 } }] });
    expect(html).toContain('<img src="https://accqui.com/partner-logos/uyare.png" alt="" width="78" height="36"');
    expect(html).toContain('<img src="https://accqui.com/partner-logos/the-med.png" alt="" width="36" height="36"');
    expect(html).toContain("The Med");
  });

  it("states when a voucher can be used and its conditions in full-size text, not only in the small print", () => {
    const rendered = template.render({ vouchers: [{ ...pass, when: "Monday to Friday, 12pm to 5pm", conditions: "Minimum spend £30. Not with <any> other offer." }] });
    expect(rendered.html).toContain("<b>When:</b> Monday to Friday, 12pm to 5pm</p>");
    expect(rendered.html).toContain("<b>Conditions:</b> Minimum spend £30. Not with &lt;any&gt; other offer.</p>");
    expect(rendered.text).toContain("  When: Monday to Friday, 12pm to 5pm");
    expect(rendered.text).toContain("  Conditions: Minimum spend £30. Not with <any> other offer.");
    const plain = template.render({ vouchers: [pass] });
    expect(plain.html).not.toContain("<b>When:</b>");
    expect(plain.html).not.toContain("<b>Conditions:</b>");
  });

  it("shows no partner logo unless it is Accqui's own PNG copy", () => {
    for (const bad of [
      { ...logo, url: "https://example.com/partner-logos/uyare.png" },
      { ...logo, url: "https://accqui.com/partner-logos/uyare.svg" },
      { ...logo, url: "javascript:alert(1)" },
      { ...logo, url: "https://accqui.com/partner-logos/../secret.png" },
      { ...logo, width: 0 },
      { ...logo, height: 1.5 },
      { ...logo, width: "183" },
      "https://accqui.com/partner-logos/uyare.png",
    ]) {
      const { html } = template.render({ vouchers: [{ ...pass, logo: bad }] });
      expect(html).not.toContain("partner-logos");
      expect(html).toContain("ACV-7K3P2Q");
    }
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

describe("duplicate warning", () => {
  it("reads every common way of writing a UK mobile as the same number", () => {
    for (const phone of ["07700 900123", "07700-900-123", "+44 7700 900123", "+447700900123", "0044 7700 900123", "+44 (0)7700 900123", "0044 (0) 7700 900123"]) {
      expect(normalisePhone(phone)).toBe("07700900123");
    }
    expect(normalisePhone("0113 496 0000")).toBe("01134960000");
    expect(normalisePhone("+44 113 496 0000")).toBe("01134960000");
    expect(normalisePhone("")).toBeUndefined();
    expect(normalisePhone(null)).toBeUndefined();
  });

  it("matches a person by email (any case) or phone, never by blanks or fragments", () => {
    expect(sameContact({ email: "Ola@Example.com" }, { email: "ola@example.com" })).toBe(true);
    expect(sameContact({ phone: "+44 7700 900123" }, { phone: "07700 900123" })).toBe(true);
    expect(sameContact({ email: "ola@example.co" }, { email: "ola@example.com" })).toBe(false);
    expect(sameContact({ phone: "0770" }, { phone: "0770" })).toBe(false);
    expect(sameContact({}, { email: null, phone: null })).toBe(false);
    expect(sameContact({ email: "", phone: "" }, { email: "", phone: "" })).toBe(false);
  });

  it("does not treat a replay of the same save as a duplicate of itself", () => {
    const rows = [
      { id: "a", email: "ola@example.com", phone: null, submission_key: "key-a" },
      { id: "b", email: null, phone: "07700 900123", submission_key: "key-b" },
      { id: "c", email: "someone@example.com", phone: "07700 900999", submission_key: "key-c" },
    ];
    expect(duplicateIds(rows, { email: "ola@example.com", phone: "+44 7700 900123" }, "key-new")).toEqual(["a", "b"]);
    expect(duplicateIds(rows, { email: "ola@example.com" }, "key-a")).toEqual([]);
    expect(duplicateIds(rows, { email: "new@example.com", phone: "07700 900000" }, "key-new")).toEqual([]);
  });
});

describe("fixing details and resending", () => {
  it("parses the edit form with the same rules as a new person", () => {
    expect(parseContact(form({ fullName: " Ola ", email: " OLA@EXAMPLE.COM ", emailConsent: "on" }))).toEqual({
      ok: true, value: { fullName: "Ola", email: "ola@example.com", emailConsent: true, marketingConsent: false },
    });
    expect(parseContact(form({ emailConsent: "on" })).ok).toBe(false);
    expect(parseContact(form({ email: "ola@example" })).ok).toBe(false);
    expect(parseFlags(form({ spunWheel: "on" }))).toEqual({ spunWheel: true, gaveFeedback: false });
    expect(parseResendKey(form({ resendKey: "1b4e28ba-2fa1-11d2-883f-0016d3cca427" })).ok).toBe(true);
    expect(parseResendKey(form({})).ok).toBe(false);
  });

  it("gives a corrected address or a new resend its own email, and a double tap the same one", () => {
    const ids = ["v2", "v1"];
    const first = voucherEmailKey("person", ids, "ola@exmaple.com");
    expect(voucherEmailKey("person", ["v1", "v2"], "OLA@exmaple.com ")).toBe(first);
    expect(voucherEmailKey("person", ids, "ola@example.com")).not.toBe(first);
    expect(voucherEmailKey("person", ids, "ola@exmaple.com", "resend-1")).not.toBe(first);
    expect(voucherEmailKey("person", ids, "ola@exmaple.com", "resend-1")).toBe(voucherEmailKey("person", ids, "ola@exmaple.com", "resend-1"));
    expect(voucherEmailKey("person", ids, "ola@exmaple.com", "resend-2")).not.toBe(voucherEmailKey("person", ids, "ola@exmaple.com", "resend-1"));
    expect(first).toMatch(/^offer-vouchers:person:[0-9a-f]{24}$/);
  });
});

describe("desk stats", () => {
  const facts = [
    { offerKey: "uyare:25pc-off", partnerId: "uyare", recipientId: "p1", emailStatus: "sent" },
    { offerKey: "the-med:10pc-off-the-whole-menu", partnerId: "the-med", recipientId: "p1", emailStatus: "sent" },
    { offerKey: "uyare:25pc-off", partnerId: "uyare", recipientId: "p2", emailStatus: "failed" },
    { offerKey: "the-med:10pc-off-the-whole-menu", partnerId: "the-med", recipientId: "p3", emailStatus: "skipped" },
    { offerKey: "kesar:15pc-off", partnerId: "kesar", recipientId: "p4", emailStatus: "sent" },
  ];
  const partners = [{ id: "uyare", name: "UYARE" }, { id: "the-med", name: "The Med" }, { id: "kesar", name: "Kesar" }];

  it("counts vouchers, people emailed (not emails) and the most popular partner", () => {
    expect(summariseVouchers(facts, partners)).toEqual({ vouchers: 5, emailed: 2, topPartner: { id: "uyare", name: "UYARE", count: 2 } });
  });

  it("breaks a tie by showcase order and shows no top partner before any voucher", () => {
    expect(summariseVouchers(facts, [...partners].reverse()).topPartner?.id).toBe("the-med");
    expect(summariseVouchers([], partners)).toEqual({ vouchers: 0, emailed: 0 });
  });

  it("counts per offer, starting every catalogue offer at zero", () => {
    const counts = countByOffer(facts, ["uyare:25pc-off", "habibi:x"]);
    expect(counts.get("uyare:25pc-off")).toBe(2);
    expect(counts.get("habibi:x")).toBe(0);
    expect(counts.get("kesar:15pc-off")).toBe(1);
  });
});
