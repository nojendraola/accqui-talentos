import { describe, expect, it } from "vitest";
import {
  LEEDS_PARTNER_SHOWCASE,
  SHOWCASE_GROUPS,
  SHOWCASE_OFFER_WINDOW,
  SHOWCASE_OFFER_WINDOW_LABEL,
  directionsUrl,
  isOfferAvailable,
  londonToday,
} from "@/lib/rewards/partner-showcase";

const byId = (id: string) => LEEDS_PARTNER_SHOWCASE.find((partner) => partner.id === id)!;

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

  it("links out over HTTPS only", () => {
    for (const partner of LEEDS_PARTNER_SHOWCASE) {
      expect(directionsUrl(partner)).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
      if (partner.link) expect(partner.link.href).toMatch(/^https:\/\//);
    }
  });

  it("runs from 26 September to 26 October 2026", () => {
    expect(SHOWCASE_OFFER_WINDOW).toEqual({ from: "2026-09-26", to: "2026-10-26" });
    expect(SHOWCASE_OFFER_WINDOW_LABEL).toBe("26 September to 26 October 2026");
  });

  it("marks an offer available only on its days, inside the window, on the London calendar", () => {
    // 19:30 BST on Saturday 26 September 2026.
    const saturday = londonToday(new Date("2026-09-26T18:30:00Z"));
    expect(saturday).toEqual({ date: "2026-09-26", weekday: 6 });
    expect(isOfferAvailable(byId("the-med"), saturday)).toBe(true);
    expect(isOfferAvailable(byId("uyare"), saturday)).toBe(false);

    // 00:30 BST on Sunday is still Saturday in UTC; London decides.
    const sunday = londonToday(new Date("2026-09-26T23:30:00Z"));
    expect(sunday).toEqual({ date: "2026-09-27", weekday: 0 });
    expect(isOfferAvailable(byId("uyare"), sunday)).toBe(true);

    expect(isOfferAvailable(byId("the-med"), londonToday(new Date("2026-09-25T12:00:00Z")))).toBe(false);
    expect(isOfferAvailable(byId("the-med"), londonToday(new Date("2026-10-27T12:00:00Z")))).toBe(false);
    expect(isOfferAvailable(byId("punjabi-heaven"), londonToday(new Date("2026-09-29T12:00:00Z")))).toBe(false);
  });
});
