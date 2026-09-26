import { officialPartnerLogoAsset } from "./official-partner-brands";

// The Leeds partner offers shown on /rent-rewards. These are OPEN offers:
// anyone can use one by mentioning Accqui when they pay, with no account and
// no points. That is why they live here and not in the points catalogue,
// which only lists offers a member redeems with points.
//
// Source: docs/rewards/leeds-launch-partner-intake-2026-09-23.md, with the
// owner's decisions of 26 Sep 2026: Punjabi Heaven shows only its 30% offer,
// The Med shows 10% off the whole menu, and every offer runs 26 September to
// 26 October 2026. Only what the partners confirmed is stated; eligible items
// stay with the business.

export const SHOWCASE_OFFER_WINDOW = { from: "2026-09-26", to: "2026-10-26" } as const;
export const SHOWCASE_OFFER_WINDOW_LABEL = "26 September to 26 October 2026";

export const SHOWCASE_GROUPS = ["Restaurants", "Cafés & desserts", "Food & groceries"] as const;
export type ShowcaseGroup = (typeof SHOWCASE_GROUPS)[number];

/** 0 = Sunday … 6 = Saturday, as `Date#getDay()` and the venue's own week. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
const EVERY_DAY: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

export type ShowcasePartner = {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly group: ShowcaseGroup;
  readonly tint: string;
  readonly area: string;
  readonly address: string;
  readonly postcode: string;
  readonly link?: { readonly href: string; readonly label: string };
  readonly logoUrl?: string;
  readonly offer: {
    readonly title: string;
    readonly when: string;
    /** Days the offer can be used AND the business is open. */
    readonly days: readonly Weekday[];
    readonly conditions: string;
  };
};

type Definition = Omit<ShowcasePartner, "logoUrl"> & { readonly brand: string };

const DEFINITIONS: readonly Definition[] = [
  {
    id: "uyare", brand: "uyare", name: "UYARE", category: "South Indian restaurant & rooftop bar", group: "Restaurants", tint: "#16324F",
    area: "Leeds city centre", address: "Victoria Gate, 3rd Floor, George Street, Leeds", postcode: "LS2 7AU",
    link: { href: "https://uyare.co.uk/", label: "Website" },
    offer: { title: "25% off", when: "Sunday to Thursday", days: [0, 1, 2, 3, 4], conditions: "The business confirms eligible items." },
  },
  {
    id: "tharavadu", brand: "tharavadu", name: "Tharavadu", category: "Keralan restaurant", group: "Restaurants", tint: "#B8492F",
    area: "Leeds city centre", address: "7–8 Mill Hill, Leeds", postcode: "LS1 5DQ",
    link: { href: "https://www.tharavadurestaurants.com/", label: "Website" },
    offer: { title: "10% off", when: "Monday to Wednesday", days: [1, 2, 3], conditions: "The business confirms eligible items." },
  },
  {
    id: "the-med", brand: "the-med", name: "The Med Greek Street Food", category: "Greek & Mediterranean street food", group: "Restaurants", tint: "#227C9D",
    area: "Hyde Park", address: "1 The Crescent, Woodhouse, Leeds", postcode: "LS6 2NW",
    link: { href: "https://medgreekfood.uk/", label: "Website" },
    offer: { title: "10% off the whole menu", when: "Every day", days: EVERY_DAY, conditions: "The business confirms eligible items." },
  },
  {
    id: "punjabi-heaven", brand: "punjabi-heaven", name: "Punjabi Heaven", category: "Punjabi restaurant", group: "Restaurants", tint: "#E07A2D",
    area: "Roundhay Road", address: "629 Roundhay Road, Leeds", postcode: "LS8 4AR",
    link: { href: "https://punjabiheaven.co.uk/", label: "Website" },
    offer: { title: "30% off", when: "Every day except Tuesday, when the restaurant is closed", days: [0, 1, 3, 4, 5, 6], conditions: "The business confirms eligible items." },
  },
  {
    id: "crumbb", brand: "crumbb", name: "Crumbb", category: "Bakery & café", group: "Cafés & desserts", tint: "#C9876A",
    area: "Hyde Park", address: "154 Hyde Park Road, Woodhouse, Leeds", postcode: "LS6 1AF",
    link: { href: "https://www.instagram.com/crumbbbakehouse/", label: "Instagram" },
    offer: { title: "20% off", when: "Every day except Monday, when the café is closed", days: [0, 2, 3, 4, 5, 6], conditions: "The business confirms eligible items." },
  },
  {
    id: "m-plus-matcha", brand: "m-plus-matcha", name: "M Plus Matcha", category: "Matcha drinks & gelato", group: "Cafés & desserts", tint: "#7DAA62",
    area: "Woodhouse", address: "26 Blenheim Terrace, Woodhouse, Leeds", postcode: "LS2 9HD",
    link: { href: "https://mplusmatcha.com/", label: "Website" },
    offer: { title: "50% off selected drinks", when: "Every day", days: EVERY_DAY, conditions: "The business confirms which drinks are included." },
  },
  {
    id: "suraj", brand: "suraj", name: "Suraj", category: "Indian sweets, savouries & groceries", group: "Food & groceries", tint: "#D95D39",
    area: "Woodhouse", address: "1 Woodsley Green, Woodhouse, Leeds", postcode: "LS6 1SD",
    link: { href: "https://www.surajstore.co.uk/", label: "Website" },
    offer: { title: "15% off food", when: "Every day", days: EVERY_DAY, conditions: "Food only. The business confirms eligible items." },
  },
  {
    // The owned website is not reliably reachable, so only directions are linked.
    id: "indian-kirana", brand: "indian-kirana", name: "Indian Kirana", category: "Indian grocery & street food", group: "Food & groceries", tint: "#F0A13E",
    area: "Burley", address: "234 Cardigan Road, Burley, Leeds", postcode: "LS6 1QL",
    offer: { title: "20% off food", when: "Every day", days: EVERY_DAY, conditions: "Food only. The business confirms eligible items." },
  },
];

/** The brand key selects the logo, never the display name, so a renamed card keeps its logo. */
export const LEEDS_PARTNER_SHOWCASE: readonly ShowcasePartner[] = DEFINITIONS.map(({ brand, ...partner }) => ({
  ...partner,
  ...(officialPartnerLogoAsset(brand) ? { logoUrl: `/api/rewards/partner-logo?brand=${encodeURIComponent(brand)}` } : {}),
}));

export function directionsUrl(partner: Pick<ShowcasePartner, "name" | "address" | "postcode">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${partner.name}, ${partner.address} ${partner.postcode}`)}`;
}

/** The venue's own calendar date and weekday, whatever zone the server runs in. */
export function londonToday(now: Date = new Date()): { date: string; weekday: Weekday } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    weekday: Math.max(0, weekdays.indexOf(part("weekday"))) as Weekday,
  };
}

export function isOfferAvailable(partner: ShowcasePartner, today: { date: string; weekday: Weekday }): boolean {
  return today.date >= SHOWCASE_OFFER_WINDOW.from
    && today.date <= SHOWCASE_OFFER_WINDOW.to
    && partner.offer.days.includes(today.weekday);
}
