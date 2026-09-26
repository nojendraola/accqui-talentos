import { describe, expect, it } from "vitest";
import {
  LEEDS_PARTNER_SHOWCASE,
  SHOWCASE_GROUPS,
  SHOWCASE_OFFER_WINDOW,
  SHOWCASE_OFFER_WINDOW_LABEL,
  directionsUrl,
  findShowcasePartner,
  hoursLabel,
  inkFor,
  isOfferAvailable,
  isOfferRunning,
  londonNow,
  offerLimitLabel,
  openStatus,
  partnerPath,
  periodsOn,
} from "@/lib/rewards/partner-showcase";

const byId = (id: string) => findShowcasePartner(id)!;
const offersOf = (id: string) => byId(id).offers.map((offer) => [offer.title, offerLimitLabel(offer) ?? null]);

function contrast(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
      const c = Number.parseInt(full.slice(start, start + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light = 0, dark = 0] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

describe("Leeds partner showcase", () => {
  it("lists all sixteen partners once each, in every filter group", () => {
    expect(LEEDS_PARTNER_SHOWCASE.map((partner) => partner.name)).toEqual([
      "UYARE", "Tharavadu", "The Med Greek Street Food", "Punjabi Heaven",
      "Crumbb", "M Plus Matcha", "Suraj", "Indian Kirana",
      "Hyde Cafe + Bar", "Kesar", "Haute Dolci", "Yed Care", "Habbibi", "Dastaan", "Akshar Supermarket",
      "Indian Tiffin Room",
    ]);
    expect(new Set(LEEDS_PARTNER_SHOWCASE.map((partner) => partner.id)).size).toBe(16);
    for (const group of SHOWCASE_GROUPS) {
      expect(LEEDS_PARTNER_SHOWCASE.some((partner) => partner.group === group)).toBe(true);
    }
  });

  it("shows every offer and people limit from the owner's partner list", () => {
    expect(offersOf("indian-kirana")).toEqual([["20% off food", null], ["Free paan", null]]);
    expect(offersOf("m-plus-matcha")).toEqual([["50% off selected drinks", "Limited to 1,500 people"], ["Free matcha giveaway", "Limited to 25 people"]]);
    expect(offersOf("hyde-park-cafe")).toEqual([["Free coffee", "Limited to 10 people"], ["10% off food", "Limited to 10 people"], ["2 cocktails for £14", "Limited to 10 people"]]);
    expect(offersOf("crumbb")).toEqual([["20% off", "Limited to 30 people"]]);
    expect(offersOf("suraj")).toEqual([["15% off food", "Limited to 40 people"]]);
    expect(offersOf("uyare")).toEqual([["25% off", "Limited to 30 people"]]);
    expect(offersOf("tharavadu")).toEqual([["10% off", "Limited to 30 people"]]);
    expect(offersOf("kesar")).toEqual([["15% off", "Limited to 20 people"]]);
    expect(offersOf("haute-dolci")).toEqual([["15% off", "For everyone"]]);
    expect(offersOf("the-med")).toEqual([["10% off the whole menu", "For everyone"]]);
    expect(offersOf("punjabi-heaven")).toEqual([["30% off", "Limited to 10 people"], ["20% off", "Limited to 10 people"]]);
    expect(offersOf("yed-care")).toEqual([["30% off", null]]);
    expect(offersOf("habibi")).toEqual([["20% off when you spend over £50", null]]);
    expect(byId("habibi").offers[0]?.when).toBe("Monday to Thursday, 5pm to 10pm");
    expect(offersOf("dastaan")).toEqual([["10% off food", "Limited to 15 people"]]);
    expect(offersOf("akshar-supermarket")).toEqual([["10% off", "Limited to 30 people"]]);
    expect(offersOf("indian-tiffin-room")).toEqual([["£12 off your first visit", "Limited to 100 people"], ["£8 off your return visit", "Limited to 100 people"]]);
    for (const offer of byId("indian-tiffin-room").offers) {
      expect(offer).toMatchObject({ when: "Monday to Friday, 12pm to 5pm", days: [1, 2, 3, 4, 5] });
      expect(offer.conditions).toBe("Minimum spend £30. Food only, dine-in only: not drinks, takeaway or delivery. Not with any other discount or promotion.");
    }
    expect(byId("indian-tiffin-room")).toMatchObject({ address: "31-32 Park Row, Leeds", postcode: "LS1 5JD" });
    expect(byId("uyare").offers[0]?.days).toEqual([0, 1, 2, 3, 4]);
    expect(byId("tharavadu").offers[0]?.days).toEqual([1, 2, 3]);
  });

  it("only offers a discount on days the business is open, where hours are known", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      for (const period of partner.hours ?? []) {
        expect(period.opens).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
        expect(period.closes).toMatch(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/);
        expect(period.opens < period.closes).toBe(true);
      }
      if (!partner.hours?.length) continue;
      for (const offer of partner.offers) {
        for (const day of offer.days) expect(periodsOn(partner, day).length, `${partner.id} day ${day}`).toBeGreaterThan(0);
      }
    }
  });

  it("publishes the intake's opening hours and nothing unconfirmed", () => {
    expect(hoursLabel(byId("uyare"), 1)).toBe("12:00–14:00, 17:00–22:00");
    expect(hoursLabel(byId("uyare"), 6)).toBe("12:00–22:00");
    expect(hoursLabel(byId("tharavadu"), 0)).toBe("Closed");
    expect(hoursLabel(byId("punjabi-heaven"), 2)).toBe("Closed");
    expect(hoursLabel(byId("crumbb"), 1)).toBe("Closed");
    expect(hoursLabel(byId("crumbb"), 6)).toBe("08:30–23:00");
    expect(hoursLabel(byId("the-med"), 2)).toBe("12:00–22:00");
    expect(hoursLabel(byId("indian-kirana"), 0)).toBe("11:00–22:00");
    expect(hoursLabel(byId("kesar"), 1)).toBe("Closed");
    expect(hoursLabel(byId("haute-dolci"), 5)).toBe("12:00–midnight");
    expect(hoursLabel(byId("dastaan"), 6)).toBe("12:30–22:30");
    expect(hoursLabel(byId("hyde-park-cafe"), 3)).toBe("08:00–17:00");
    expect(hoursLabel(byId("hyde-park-cafe"), 4)).toBe("08:00–22:30");
    expect(byId("hyde-park-cafe")).toMatchObject({ address: "6 Headingley Lane, Hyde Park, Leeds", postcode: "LS6 2AS" });
    expect(byId("habibi")).toMatchObject({ address: "Victoria Gate, 3rd Floor Rooftop, George Street, Leeds", postcode: "LS2 7AU" });
    expect(byId("habibi").hours).toBeUndefined();
    expect(directionsUrl(byId("hyde-park-cafe"))).toBe("https://www.google.com/maps/search/?api=1&query=Hyde%20Cafe%20%2B%20Bar%2C%206%20Headingley%20Lane%2C%20Hyde%20Park%2C%20Leeds%2C%20LS6%202AS");
    for (const partner of LEEDS_PARTNER_SHOWCASE.filter((item) => !item.hours?.length)) {
      expect(hoursLabel(partner, 1)).toBeUndefined();
      expect(openStatus(partner, londonNow())).toBeUndefined();
    }
  });

  it("states services and access only where the business publishes them", () => {
    expect(byId("tharavadu").services).toEqual(["Dine-in", "Takeaway", "Delivery"]);
    expect(byId("tharavadu").access).toMatch(/ramp/);
    for (const id of ["crumbb", "suraj", "indian-kirana"]) expect(byId(id).services).toBeUndefined();
    expect(LEEDS_PARTNER_SHOWCASE.filter((partner) => partner.access)).toHaveLength(1);
  });

  it("serves logos only from Accqui's own copies, keyed by partner id, and a wordmark otherwise", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE.filter((item) => item.logo)) {
      expect(partner.logo).toEqual({ src: `/partner-logos/${partner.id}.png`, width: expect.any(Number), height: expect.any(Number) });
    }
    expect(LEEDS_PARTNER_SHOWCASE.filter((partner) => partner.logo).map((partner) => partner.id)).toEqual(
      expect.arrayContaining([
        "uyare", "tharavadu", "the-med", "punjabi-heaven", "crumbb", "m-plus-matcha", "suraj", "indian-kirana",
        "kesar", "haute-dolci", "yed-care", "dastaan", "akshar-supermarket", "indian-tiffin-room", "hyde-park-cafe", "habibi",
      ]),
    );
  });

  it("claims nothing the partners did not confirm and says nothing about points", () => {
    const text = JSON.stringify(LEEDS_PARTNER_SHOWCASE).toLowerCase();
    for (const forbidden of ["points", "sign in", "per member", "one use", "£10 ", "maximum saving", "voucher", "__"]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("links out over HTTPS, gives directions only to a confirmed address, and has a page per partner", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      const directions = directionsUrl(partner);
      if (partner.address) expect(directions).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
      else expect(directions).toBeUndefined();
      if (partner.link) expect(partner.link.href).toMatch(/^https:\/\//);
      expect(partnerPath(partner)).toBe(`/rent-rewards/partners/${partner.id}`);
      expect(findShowcasePartner(partner.id)).toBe(partner);
    }
    expect(findShowcasePartner("not-a-partner")).toBeUndefined();
  });

  it("runs from 26 September to 26 October 2026", () => {
    expect(SHOWCASE_OFFER_WINDOW).toEqual({ from: "2026-09-26", to: "2026-10-26" });
    expect(SHOWCASE_OFFER_WINDOW_LABEL).toBe("26 September to 26 October 2026");
  });

  it("reads the venue's London clock, whatever the server's zone", () => {
    expect(londonNow(new Date("2026-09-26T18:30:00Z"))).toEqual({ date: "2026-09-26", weekday: 6, minutes: 19 * 60 + 30 });
    // 00:30 BST on Sunday is still Saturday in UTC; London decides.
    expect(londonNow(new Date("2026-09-26T23:30:00Z"))).toEqual({ date: "2026-09-27", weekday: 0, minutes: 30 });
    // After the clocks go back on 25 October, London is UTC.
    expect(londonNow(new Date("2026-10-26T12:00:00Z"))).toEqual({ date: "2026-10-26", weekday: 1, minutes: 12 * 60 });
  });

  it("marks an offer available only on its days and inside the window", () => {
    const saturday = londonNow(new Date("2026-09-26T18:30:00Z"));
    expect(isOfferAvailable(byId("the-med"), saturday)).toBe(true);
    expect(isOfferAvailable(byId("uyare"), saturday)).toBe(false);
    expect(isOfferAvailable(byId("habibi"), saturday)).toBe(false);
    expect(isOfferAvailable(byId("habibi"), londonNow(new Date("2026-09-28T17:00:00Z")))).toBe(true);
    expect(isOfferAvailable(byId("uyare"), londonNow(new Date("2026-09-26T23:30:00Z")))).toBe(true);
    expect(isOfferAvailable(byId("the-med"), londonNow(new Date("2026-09-25T12:00:00Z")))).toBe(false);
    expect(isOfferAvailable(byId("the-med"), londonNow(new Date("2026-10-27T12:00:00Z")))).toBe(false);
    expect(isOfferAvailable(byId("punjabi-heaven"), londonNow(new Date("2026-09-29T12:00:00Z")))).toBe(false);
    const [thirty, twenty] = byId("punjabi-heaven").offers;
    expect(isOfferRunning(thirty!, saturday) && isOfferRunning(twenty!, saturday)).toBe(true);
  });

  it("says whether a place is open now, and when it opens next", () => {
    const at = (iso: string) => londonNow(new Date(iso));
    expect(openStatus(byId("the-med"), at("2026-09-26T18:30:00Z"))).toEqual({ open: true, label: "Open until 22:00" });
    // 15:00 BST on a Monday: between UYARE's lunch and dinner services.
    expect(openStatus(byId("uyare"), at("2026-09-28T14:00:00Z"))).toEqual({ open: false, label: "Opens at 17:00" });
    expect(openStatus(byId("uyare"), at("2026-09-28T21:30:00Z"))).toEqual({ open: false, label: "Closed for today" });
    expect(openStatus(byId("tharavadu"), at("2026-09-27T12:00:00Z"))).toEqual({ open: false, label: "Closed today" });
    // Friday 23:30 BST at Haute Dolci, which closes at midnight.
    expect(openStatus(byId("haute-dolci"), at("2026-10-02T22:30:00Z"))).toEqual({ open: true, label: "Open until midnight" });
    // Closing time is exclusive: at 22:00 the kitchen has closed.
    expect(openStatus(byId("the-med"), at("2026-09-26T21:00:00Z"))).toEqual({ open: false, label: "Closed for today" });
  });

  it("chooses readable text on every brand tint", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      expect(contrast(inkFor(partner.tint), partner.tint), partner.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});
