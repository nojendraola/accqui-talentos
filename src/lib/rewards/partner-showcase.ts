import { officialPartnerLogoAsset } from "./official-partner-brands";

// The Leeds partner offers shown on /rent-rewards. These are OPEN offers:
// anyone can use one by mentioning Accqui when they pay, with no account and
// no points. That is why they live here and not in the points catalogue,
// which only lists offers a member redeems with points.
//
// Source: docs/rewards/leeds-launch-partner-intake-2026-09-23.md, with the
// owner's decisions of 26 Sep 2026: Punjabi Heaven shows only its 30% offer,
// The Med shows 10% off the whole menu, and every offer runs 26 September to
// 26 October 2026. Only what the partners confirmed or publish themselves is
// stated; eligible items stay with the business. Services and access are
// listed only where the business publishes them.

export const SHOWCASE_OFFER_WINDOW = { from: "2026-09-26", to: "2026-10-26" } as const;
export const SHOWCASE_OFFER_WINDOW_LABEL = "26 September to 26 October 2026";
export const SHOWCASE_PATH = "/rent-rewards";

export const SHOWCASE_GROUPS = ["Restaurants", "Cafés & desserts", "Food & groceries"] as const;
export type ShowcaseGroup = (typeof SHOWCASE_GROUPS)[number];

/** 0 = Sunday … 6 = Saturday, as `Date#getDay()` and the venue's own week. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const EVERY_DAY: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** One opening period in the venue's local time; a day can have two (lunch and dinner). */
export type OpeningPeriod = { readonly day: Weekday; readonly opens: string; readonly closes: string };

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
  readonly hours: readonly OpeningPeriod[];
  readonly services?: readonly string[];
  readonly access?: string;
  readonly offer: {
    readonly title: string;
    readonly when: string;
    /** Days the offer can be used AND the business is open. */
    readonly days: readonly Weekday[];
    readonly conditions: string;
  };
};

type Definition = Omit<ShowcasePartner, "logoUrl"> & { readonly brand: string };

const daily = (opens: string, closes: string, days: readonly Weekday[] = EVERY_DAY): OpeningPeriod[] =>
  days.map((day) => ({ day, opens, closes }));
const weekdaysSplit = daily("12:00", "14:00", [1, 2, 3, 4, 5]).concat(daily("17:00", "22:00", [1, 2, 3, 4, 5]));

const DEFINITIONS: readonly Definition[] = [
  {
    id: "uyare", brand: "uyare", name: "UYARE", category: "South Indian restaurant & rooftop bar", group: "Restaurants", tint: "#16324F",
    area: "Leeds city centre", address: "Victoria Gate, 3rd Floor, George Street, Leeds", postcode: "LS2 7AU",
    link: { href: "https://uyare.co.uk/", label: "Website" },
    hours: [...weekdaysSplit, ...daily("12:00", "22:00", [6]), ...daily("12:00", "20:00", [0])],
    services: ["Dine-in"],
    offer: { title: "25% off", when: "Sunday to Thursday", days: [0, 1, 2, 3, 4], conditions: "The business confirms eligible items." },
  },
  {
    id: "tharavadu", brand: "tharavadu", name: "Tharavadu", category: "Keralan restaurant", group: "Restaurants", tint: "#B8492F",
    area: "Leeds city centre", address: "7–8 Mill Hill, Leeds", postcode: "LS1 5DQ",
    link: { href: "https://www.tharavadurestaurants.com/", label: "Website" },
    hours: [...weekdaysSplit, ...daily("12:00", "22:00", [6])],
    services: ["Dine-in", "Takeaway", "Delivery"],
    access: "Wheelchair access with the restaurant's ramp",
    offer: { title: "10% off", when: "Monday to Wednesday", days: [1, 2, 3], conditions: "The business confirms eligible items." },
  },
  {
    id: "the-med", brand: "the-med", name: "The Med Greek Street Food", category: "Greek & Mediterranean street food", group: "Restaurants", tint: "#227C9D",
    area: "Hyde Park", address: "1 The Crescent, Woodhouse, Leeds", postcode: "LS6 2NW",
    link: { href: "https://medgreekfood.uk/", label: "Website" },
    hours: daily("12:00", "22:00"),
    services: ["Dine-in", "Takeaway", "Collection", "Delivery", "Walk-ins only"],
    offer: { title: "10% off the whole menu", when: "Every day", days: EVERY_DAY, conditions: "The business confirms eligible items." },
  },
  {
    id: "punjabi-heaven", brand: "punjabi-heaven", name: "Punjabi Heaven", category: "Punjabi restaurant", group: "Restaurants", tint: "#E07A2D",
    area: "Roundhay Road", address: "629 Roundhay Road, Leeds", postcode: "LS8 4AR",
    link: { href: "https://punjabiheaven.co.uk/", label: "Website" },
    hours: [...daily("17:00", "22:00", [1, 3, 4]), ...daily("17:00", "22:30", [5]), ...daily("13:00", "22:30", [6]), ...daily("13:00", "22:00", [0])],
    services: ["Dine-in", "Takeaway", "Delivery"],
    offer: { title: "30% off", when: "Every day except Tuesday, when the restaurant is closed", days: [0, 1, 3, 4, 5, 6], conditions: "The business confirms eligible items." },
  },
  {
    id: "crumbb", brand: "crumbb", name: "Crumbb", category: "Bakery & café", group: "Cafés & desserts", tint: "#C9876A",
    area: "Hyde Park", address: "154 Hyde Park Road, Woodhouse, Leeds", postcode: "LS6 1AF",
    link: { href: "https://www.instagram.com/crumbbbakehouse/", label: "Instagram" },
    hours: [...daily("10:00", "22:00", [2, 3, 4, 0]), ...daily("10:00", "23:00", [5]), ...daily("08:30", "23:00", [6])],
    offer: { title: "20% off", when: "Every day except Monday, when the café is closed", days: [0, 2, 3, 4, 5, 6], conditions: "The business confirms eligible items." },
  },
  {
    id: "m-plus-matcha", brand: "m-plus-matcha", name: "M Plus Matcha", category: "Matcha drinks & gelato", group: "Cafés & desserts", tint: "#7DAA62",
    area: "Woodhouse", address: "26 Blenheim Terrace, Woodhouse, Leeds", postcode: "LS2 9HD",
    link: { href: "https://mplusmatcha.com/", label: "Website" },
    hours: daily("10:30", "20:00"),
    services: ["Dine-in"],
    offer: { title: "50% off selected drinks", when: "Every day", days: EVERY_DAY, conditions: "The business confirms which drinks are included." },
  },
  {
    id: "suraj", brand: "suraj", name: "Suraj", category: "Indian sweets, savouries & groceries", group: "Food & groceries", tint: "#D95D39",
    area: "Woodhouse", address: "1 Woodsley Green, Woodhouse, Leeds", postcode: "LS6 1SD",
    link: { href: "https://www.surajstore.co.uk/", label: "Website" },
    hours: [...daily("09:00", "20:00", [1, 2, 3, 4]), ...daily("09:00", "21:00", [5, 6, 0])],
    offer: { title: "15% off food", when: "Every day", days: EVERY_DAY, conditions: "Food only. The business confirms eligible items." },
  },
  {
    // The owned website is not reliably reachable, so only directions are linked.
    id: "indian-kirana", brand: "indian-kirana", name: "Indian Kirana", category: "Indian grocery & street food", group: "Food & groceries", tint: "#F0A13E",
    area: "Burley", address: "234 Cardigan Road, Burley, Leeds", postcode: "LS6 1QL",
    hours: [...daily("10:30", "22:00", [1, 2, 3, 4, 5, 6]), ...daily("11:00", "22:00", [0])],
    offer: { title: "20% off food", when: "Every day", days: EVERY_DAY, conditions: "Food only. The business confirms eligible items." },
  },
];

/** The brand key selects the logo, never the display name, so a renamed card keeps its logo. */
export const LEEDS_PARTNER_SHOWCASE: readonly ShowcasePartner[] = DEFINITIONS.map(({ brand, ...partner }) => ({
  ...partner,
  ...(officialPartnerLogoAsset(brand) ? { logoUrl: `/api/rewards/partner-logo?brand=${encodeURIComponent(brand)}` } : {}),
}));

export function findShowcasePartner(id: string): ShowcasePartner | undefined {
  return LEEDS_PARTNER_SHOWCASE.find((partner) => partner.id === id);
}

export function partnerPath(partner: Pick<ShowcasePartner, "id">): string {
  return `${SHOWCASE_PATH}/partners/${encodeURIComponent(partner.id)}`;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** White or ink text, whichever has the higher WCAG contrast on the partner's brand tint. */
export function inkFor(tint: string): string {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => channel(Number.parseInt(tint.slice(start, start + 2), 16)));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? "#fff" : "#0f111e";
}

export function directionsUrl(partner: Pick<ShowcasePartner, "name" | "address" | "postcode">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${partner.name}, ${partner.address} ${partner.postcode}`)}`;
}

/** The venue's own date, weekday and minute of the day, whatever zone the server runs in. */
export type LondonMoment = { readonly date: string; readonly weekday: Weekday; readonly minutes: number };

export function londonNow(now: Date = new Date()): LondonMoment {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    weekday: Math.max(0, weekdays.indexOf(part("weekday"))) as Weekday,
    minutes: Number(part("hour")) * 60 + Number(part("minute")),
  };
}

export function isOfferAvailable(partner: ShowcasePartner, today: Pick<LondonMoment, "date" | "weekday">): boolean {
  return today.date >= SHOWCASE_OFFER_WINDOW.from
    && today.date <= SHOWCASE_OFFER_WINDOW.to
    && partner.offer.days.includes(today.weekday);
}

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function periodsOn(partner: ShowcasePartner, day: Weekday): readonly OpeningPeriod[] {
  return partner.hours.filter((period) => period.day === day).sort((a, b) => toMinutes(a.opens) - toMinutes(b.opens));
}

export function hoursLabel(partner: ShowcasePartner, day: Weekday): string {
  const periods = periodsOn(partner, day);
  return periods.length ? periods.map((period) => `${period.opens}–${period.closes}`).join(", ") : "Closed";
}

export type OpenStatus = { readonly open: boolean; readonly label: string };

/** "Open until 22:00", "Opens at 17:00" or "Closed today", from the published hours. */
export function openStatus(partner: ShowcasePartner, now: Pick<LondonMoment, "weekday" | "minutes">): OpenStatus {
  const periods = periodsOn(partner, now.weekday);
  const current = periods.find((period) => now.minutes >= toMinutes(period.opens) && now.minutes < toMinutes(period.closes));
  if (current) return { open: true, label: `Open until ${current.closes}` };
  const next = periods.find((period) => now.minutes < toMinutes(period.opens));
  if (next) return { open: false, label: `Opens at ${next.opens}` };
  return { open: false, label: periods.length ? "Closed for today" : "Closed today" };
}
