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
  londonNow,
  openStatus,
  partnerPath,
  periodsOn,
} from "@/lib/rewards/partner-showcase";

const byId = (id: string) => findShowcasePartner(id)!;

function contrast(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
      const c = Number.parseInt(full.slice(start, start + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

describe("Leeds partner showcase", () => {
  it("lists the eight approved partners once each, in every filter group", () => {
    expect(LEEDS_PARTNER_SHOWCASE.map((partner) => partner.name)).toEqual([
      "UYARE", "Tharavadu", "The Med Greek Street Food", "Punjabi Heaven",
      "Crumbb", "M Plus Matcha", "Suraj", "Indian Kirana",
    ]);
    expect(new Set(LEEDS_PARTNER_SHOWCASE.map((partner) => partner.id)).size).toBe(8);
    for (const group of SHOWCASE_GROUPS) {
      expect(LEEDS_PARTNER_SHOWCASE.some((partner) => partner.group === group)).toBe(true);
    }
  });

  it("shows the owner-approved offers only", () => {
    expect(LEEDS_PARTNER_SHOWCASE.map((partner) => [partner.id, partner.offer.title])).toEqual([
      ["uyare", "25% off"],
      ["tharavadu", "10% off"],
      ["the-med", "10% off the whole menu"],
      ["punjabi-heaven", "30% off"],
      ["crumbb", "20% off"],
      ["m-plus-matcha", "50% off selected drinks"],
      ["suraj", "15% off food"],
      ["indian-kirana", "20% off food"],
    ]);
    expect(byId("uyare").offer.days).toEqual([0, 1, 2, 3, 4]);
    expect(byId("tharavadu").offer.days).toEqual([1, 2, 3]);
  });

  it("only offers a discount on days the business is open", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      for (const day of partner.offer.days) expect(periodsOn(partner, day).length, `${partner.id} day ${day}`).toBeGreaterThan(0);
      for (const period of partner.hours) {
        expect(period.opens).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
        expect(period.closes).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
        expect(period.opens < period.closes).toBe(true);
      }
    }
  });

  it("publishes the intake's opening hours", () => {
    expect(hoursLabel(byId("uyare"), 1)).toBe("12:00–14:00, 17:00–22:00");
    expect(hoursLabel(byId("uyare"), 6)).toBe("12:00–22:00");
    expect(hoursLabel(byId("tharavadu"), 0)).toBe("Closed");
    expect(hoursLabel(byId("punjabi-heaven"), 2)).toBe("Closed");
    expect(hoursLabel(byId("crumbb"), 1)).toBe("Closed");
    expect(hoursLabel(byId("crumbb"), 6)).toBe("08:30–23:00");
    expect(hoursLabel(byId("the-med"), 2)).toBe("12:00–22:00");
    expect(hoursLabel(byId("indian-kirana"), 0)).toBe("11:00–22:00");
  });

  it("states services and access only where the business publishes them", () => {
    expect(byId("tharavadu").services).toEqual(["Dine-in", "Takeaway", "Delivery"]);
    expect(byId("tharavadu").access).toMatch(/ramp/);
    for (const id of ["crumbb", "suraj", "indian-kirana"]) expect(byId(id).services).toBeUndefined();
    expect(LEEDS_PARTNER_SHOWCASE.filter((partner) => partner.access)).toHaveLength(1);
  });

  it("serves logos only through Accqui's allowlisted proxy, with a wordmark for Indian Kirana", () => {
    const withLogo = LEEDS_PARTNER_SHOWCASE.filter((partner) => partner.logoUrl);
    expect(withLogo).toHaveLength(7);
    for (const partner of withLogo) {
      expect(partner.logoUrl).toMatch(/^\/api\/rewards\/partner-logo\?brand=[a-z-]+$/);
    }
    expect(byId("indian-kirana").logoUrl).toBeUndefined();
  });

  it("claims nothing the partners did not confirm and says nothing about points", () => {
    const text = JSON.stringify(LEEDS_PARTNER_SHOWCASE).toLowerCase();
    for (const forbidden of ["points", "sign in", "per member", "one use", "£10", "maximum saving", "voucher"]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("links out over HTTPS and to a public page per partner", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      expect(directionsUrl(partner)).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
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
    expect(isOfferAvailable(byId("uyare"), londonNow(new Date("2026-09-26T23:30:00Z")))).toBe(true);
    expect(isOfferAvailable(byId("the-med"), londonNow(new Date("2026-09-25T12:00:00Z")))).toBe(false);
    expect(isOfferAvailable(byId("the-med"), londonNow(new Date("2026-10-27T12:00:00Z")))).toBe(false);
    expect(isOfferAvailable(byId("punjabi-heaven"), londonNow(new Date("2026-09-29T12:00:00Z")))).toBe(false);
  });

  it("says whether a place is open now, and when it opens next", () => {
    const at = (iso: string) => londonNow(new Date(iso));
    expect(openStatus(byId("the-med"), at("2026-09-26T18:30:00Z"))).toEqual({ open: true, label: "Open until 22:00" });
    // 15:00 BST on a Monday: between UYARE's lunch and dinner services.
    expect(openStatus(byId("uyare"), at("2026-09-28T14:00:00Z"))).toEqual({ open: false, label: "Opens at 17:00" });
    expect(openStatus(byId("uyare"), at("2026-09-28T21:30:00Z"))).toEqual({ open: false, label: "Closed for today" });
    expect(openStatus(byId("tharavadu"), at("2026-09-27T12:00:00Z"))).toEqual({ open: false, label: "Closed today" });
    // Closing time is exclusive: at 22:00 the kitchen has closed.
    expect(openStatus(byId("the-med"), at("2026-09-26T21:00:00Z"))).toEqual({ open: false, label: "Closed for today" });
  });

  it("chooses readable text on every brand tint", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      expect(contrast(inkFor(partner.tint), partner.tint), partner.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});
