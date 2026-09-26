import { partnerLogo, type PartnerLogo } from "./partner-logos";

// The Leeds partner offers shown on /rent-rewards. These are OPEN offers:
// anyone can use one by mentioning Accqui when they pay, with no account and
// no points. That is why they live here and not in the points catalogue,
// which only lists offers a member redeems with points.
//
// Sources: docs/rewards/leeds-launch-partner-intake-2026-09-23.md for the
// first eight partners' addresses, hours and services, and the owner's
// partner list of 26 Sep 2026 for every offer and people limit. Every offer
// runs 26 September to 26 October 2026. Only what the partners confirmed or
// publish themselves is stated: a partner without a confirmed address or
// hours shows neither, and eligible items stay with the business.

export const SHOWCASE_OFFER_WINDOW = { from: "2026-09-26", to: "2026-10-26" } as const;
export const SHOWCASE_OFFER_WINDOW_LABEL = "26 September to 26 October 2026";
export const SHOWCASE_PATH = "/rent-rewards";

export const SHOWCASE_GROUPS = ["Restaurants", "Cafés & desserts", "Food & groceries", "More places"] as const;
export type ShowcaseGroup = (typeof SHOWCASE_GROUPS)[number];

/** 0 = Sunday … 6 = Saturday, as `Date#getDay()` and the venue's own week. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const EVERY_DAY: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** One opening period in the venue's local time; a day can have two (lunch and dinner). "24:00" closes at midnight. */
export type OpeningPeriod = { readonly day: Weekday; readonly opens: string; readonly closes: string };

export type ShowcaseOffer = {
  readonly title: string;
  /** When the offer runs, in words; omitted when the partner set no days. */
  readonly when?: string;
  /** Days the offer can be used AND, where hours are known, the business is open. */
  readonly days: readonly Weekday[];
  /** How many people the partner will honour it for; omitted when not set. */
  readonly limit?: number;
  /** The partner said the offer is for everyone, with no people limit. */
  readonly forEveryone?: true;
  readonly conditions: string;
};

export type ShowcasePartner = {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly group: ShowcaseGroup;
  readonly tint: string;
  readonly area: string;
  readonly address?: string;
  readonly postcode?: string;
  readonly link?: { readonly href: string; readonly label: string };
  readonly logo?: PartnerLogo;
  readonly hours?: readonly OpeningPeriod[];
  readonly services?: readonly string[];
  readonly access?: string;
  readonly offers: readonly ShowcaseOffer[];
};

type Definition = Omit<ShowcasePartner, "logo">;

const daily = (opens: string, closes: string, days: readonly Weekday[] = EVERY_DAY): OpeningPeriod[] =>
  days.map((day) => ({ day, opens, closes }));
const weekdaysSplit = daily("12:00", "14:00", [1, 2, 3, 4, 5]).concat(daily("17:00", "22:00", [1, 2, 3, 4, 5]));
const ELIGIBLE = "The business confirms eligible items.";
const FOOD_ONLY = "Food only. The business confirms eligible items.";
const EXCEPT_TUESDAY: readonly Weekday[] = [0, 1, 3, 4, 5, 6];
/** Indian Tiffin Room's pilot, agreed 26 Sep 2026: 100 winners, each with both vouchers. */
const TIFFIN_ROOM_PILOT = {
  when: "Monday to Friday, 12pm to 5pm",
  days: [1, 2, 3, 4, 5] as readonly Weekday[],
  limit: 100,
  conditions: "Minimum spend £30. Food only, dine-in only: not drinks, takeaway or delivery. Not with any other discount or promotion.",
} as const;

const DEFINITIONS: readonly Definition[] = [
  {
    id: "uyare", name: "UYARE", category: "South Indian restaurant & rooftop bar", group: "Restaurants", tint: "#16324F",
    area: "Leeds city centre", address: "Victoria Gate, 3rd Floor, George Street, Leeds", postcode: "LS2 7AU",
    link: { href: "https://uyare.co.uk/", label: "Website" },
    hours: [...weekdaysSplit, ...daily("12:00", "22:00", [6]), ...daily("12:00", "20:00", [0])],
    services: ["Dine-in"],
    offers: [{ title: "25% off", when: "Sunday to Thursday", days: [0, 1, 2, 3, 4], limit: 30, conditions: ELIGIBLE }],
  },
  {
    id: "tharavadu", name: "Tharavadu", category: "Keralan restaurant", group: "Restaurants", tint: "#B8492F",
    area: "Leeds city centre", address: "7–8 Mill Hill, Leeds", postcode: "LS1 5DQ",
    link: { href: "https://www.tharavadurestaurants.com/", label: "Website" },
    hours: [...weekdaysSplit, ...daily("12:00", "22:00", [6])],
    services: ["Dine-in", "Takeaway", "Delivery"],
    access: "Wheelchair access with the restaurant's ramp",
    offers: [{ title: "10% off", when: "Monday to Wednesday", days: [1, 2, 3], limit: 30, conditions: ELIGIBLE }],
  },
  {
    id: "the-med", name: "The Med Greek Street Food", category: "Greek & Mediterranean street food", group: "Restaurants", tint: "#227C9D",
    area: "Hyde Park", address: "1 The Crescent, Woodhouse, Leeds", postcode: "LS6 2NW",
    link: { href: "https://medgreekfood.uk/", label: "Website" },
    hours: daily("12:00", "22:00"),
    services: ["Dine-in", "Takeaway", "Collection", "Delivery", "Walk-ins only"],
    offers: [{ title: "10% off the whole menu", when: "Every day", days: EVERY_DAY, forEveryone: true, conditions: ELIGIBLE }],
  },
  {
    id: "punjabi-heaven", name: "Punjabi Heaven", category: "Punjabi restaurant", group: "Restaurants", tint: "#E07A2D",
    area: "Roundhay Road", address: "629 Roundhay Road, Leeds", postcode: "LS8 4AR",
    link: { href: "https://punjabiheaven.co.uk/", label: "Website" },
    hours: [...daily("17:00", "22:00", [1, 3, 4]), ...daily("17:00", "22:30", [5]), ...daily("13:00", "22:30", [6]), ...daily("13:00", "22:00", [0])],
    services: ["Dine-in", "Takeaway", "Delivery"],
    offers: [
      { title: "30% off", when: "Every day except Tuesday, when the restaurant is closed", days: EXCEPT_TUESDAY, limit: 10, conditions: ELIGIBLE },
      { title: "20% off", when: "Every day except Tuesday, when the restaurant is closed", days: EXCEPT_TUESDAY, limit: 10, conditions: ELIGIBLE },
    ],
  },
  {
    id: "crumbb", name: "Crumbb", category: "Bakery & café", group: "Cafés & desserts", tint: "#C9876A",
    area: "Hyde Park", address: "154 Hyde Park Road, Woodhouse, Leeds", postcode: "LS6 1AF",
    link: { href: "https://www.instagram.com/crumbbbakehouse/", label: "Instagram" },
    hours: [...daily("10:00", "22:00", [2, 3, 4, 0]), ...daily("10:00", "23:00", [5]), ...daily("08:30", "23:00", [6])],
    offers: [{ title: "20% off", when: "Every day except Monday, when the café is closed", days: [0, 2, 3, 4, 5, 6], limit: 30, conditions: ELIGIBLE }],
  },
  {
    id: "m-plus-matcha", name: "M Plus Matcha", category: "Matcha drinks & gelato", group: "Cafés & desserts", tint: "#7DAA62",
    area: "Woodhouse", address: "26 Blenheim Terrace, Woodhouse, Leeds", postcode: "LS2 9HD",
    link: { href: "https://mplusmatcha.com/", label: "Website" },
    hours: daily("10:30", "20:00"),
    services: ["Dine-in"],
    offers: [
      { title: "50% off selected drinks", when: "Every day", days: EVERY_DAY, limit: 1500, conditions: "The business confirms which drinks are included." },
      { title: "Free matcha giveaway", when: "Every day", days: EVERY_DAY, limit: 25, conditions: "The business confirms how the giveaway is claimed." },
    ],
  },
  {
    id: "suraj", name: "Suraj", category: "Indian sweets, savouries & groceries", group: "Food & groceries", tint: "#D95D39",
    area: "Woodhouse", address: "1 Woodsley Green, Woodhouse, Leeds", postcode: "LS6 1SD",
    link: { href: "https://www.surajstore.co.uk/", label: "Website" },
    hours: [...daily("09:00", "20:00", [1, 2, 3, 4]), ...daily("09:00", "21:00", [5, 6, 0])],
    offers: [{ title: "15% off food", when: "Every day", days: EVERY_DAY, limit: 40, conditions: FOOD_ONLY }],
  },
  {
    // The owned website is not reliably reachable, so only directions are linked.
    id: "indian-kirana", name: "Indian Kirana", category: "Indian grocery & street food", group: "Food & groceries", tint: "#F0A13E",
    area: "Burley", address: "234 Cardigan Road, Burley, Leeds", postcode: "LS6 1QL",
    hours: [...daily("10:30", "22:00", [1, 2, 3, 4, 5, 6]), ...daily("11:00", "22:00", [0])],
    offers: [
      { title: "20% off food", when: "Every day", days: EVERY_DAY, conditions: FOOD_ONLY },
      { title: "Free paan", when: "Every day", days: EVERY_DAY, conditions: "The business confirms how it is claimed." },
    ],
  },
  // Partners added from the owner's list of 26 Sep 2026. Address, hours and
  // website appear only where the business's own website confirms them;
  // otherwise the card shows the name and the offers alone.
  {
    // Listed as "Hyde Park Cafe"; the owner confirmed it is Hyde Cafe + Bar and renamed it on 26 Sep 2026.
    // The id keeps the old name so links and offer keys stay the same. Address and hours from its website.
    id: "hyde-park-cafe", name: "Hyde Cafe + Bar", category: "Café", group: "Cafés & desserts", tint: "#3F5E4A",
    area: "Hyde Park", address: "6 Headingley Lane, Hyde Park, Leeds", postcode: "LS6 2AS",
    link: { href: "https://hydeleeds.co.uk/", label: "Website" },
    hours: [...daily("08:00", "17:00", [0, 1, 2, 3]), ...daily("08:00", "22:30", [4, 5, 6])],
    offers: [
      { title: "Free coffee", days: EVERY_DAY, limit: 10, conditions: "The business confirms how it is claimed." },
      { title: "10% off food", days: EVERY_DAY, limit: 10, conditions: FOOD_ONLY },
      { title: "2 cocktails for £14", days: EVERY_DAY, limit: 10, conditions: "The business confirms which cocktails are included." },
    ],
  },
  {
    id: "kesar", name: "Kesar", category: "Indian restaurant & bar", group: "Restaurants", tint: "#C27C0E",
    area: "Cardigan Road", address: "142 Cardigan Road, Leeds", postcode: "LS6 1LU",
    link: { href: "https://kesarrestaurant.co.uk/", label: "Website" },
    hours: daily("17:00", "22:00", [2, 3, 4, 5, 6, 0]),
    offers: [{ title: "15% off", when: "Every day except Monday, when the restaurant is closed", days: [0, 2, 3, 4, 5, 6], limit: 20, conditions: ELIGIBLE }],
  },
  {
    id: "haute-dolci", name: "Haute Dolci", category: "Dessert parlour", group: "Cafés & desserts", tint: "#7A3E5C",
    area: "Leeds city centre", address: "The Light, The Headrow, Leeds", postcode: "LS1 8TL",
    link: { href: "https://hautedolci.co.uk/stores/leeds/", label: "Website" },
    hours: [...daily("12:00", "23:00", [1, 2, 3, 4]), ...daily("12:00", "24:00", [5]), ...daily("11:00", "24:00", [6]), ...daily("11:00", "23:00", [0])],
    offers: [{ title: "15% off", when: "Every day", days: EVERY_DAY, forEveryone: true, conditions: ELIGIBLE }],
  },
  {
    id: "yed-care", name: "Yed Care", category: "Leeds partner", group: "More places", tint: "#4A6FA5",
    area: "Leeds",
    // Raised from 15% by the owner on 26 Sep 2026, before any 15% voucher was issued.
    offers: [{ title: "30% off", days: EVERY_DAY, conditions: ELIGIBLE }],
  },
  {
    // Listed as "Habibi"; the owner confirmed it is Habbibi at Victoria Gate and renamed it on 26 Sep 2026.
    // The id keeps the old spelling so links and offer keys stay the same. Its website gives the address but no hours.
    id: "habibi", name: "Habbibi", category: "Restaurant", group: "Restaurants", tint: "#8C2F39",
    area: "Leeds city centre", address: "Victoria Gate, 3rd Floor Rooftop, George Street, Leeds", postcode: "LS2 7AU",
    link: { href: "https://www.habbibi.co.uk/leeds", label: "Website" },
    offers: [{ title: "20% off when you spend over £50", when: "Monday to Thursday, 5pm to 10pm", days: [1, 2, 3, 4], conditions: ELIGIBLE }],
  },
  {
    id: "dastaan", name: "Dastaan", category: "Modern Indian restaurant", group: "Restaurants", tint: "#6B4E9B",
    area: "Adel", address: "473 Otley Road, Adel, Leeds", postcode: "LS16 7NR",
    link: { href: "https://dastaan.co.uk/", label: "Website" },
    hours: [...daily("17:00", "22:30", [1, 2, 3, 4, 5]), ...daily("12:30", "22:30", [6, 0])],
    offers: [{ title: "10% off food", when: "Every day", days: EVERY_DAY, limit: 15, conditions: FOOD_ONLY }],
  },
  {
    id: "akshar-supermarket", name: "Akshar Supermarket", category: "Indian groceries", group: "Food & groceries", tint: "#2E7D5B",
    area: "Leeds",
    offers: [{ title: "10% off", days: EVERY_DAY, limit: 30, conditions: ELIGIBLE }],
  },
  {
    id: "indian-tiffin-room", name: "Indian Tiffin Room", category: "Indian restaurant", group: "Restaurants", tint: "#1F6F78",
    area: "Leeds city centre", address: "31-32 Park Row, Leeds", postcode: "LS1 5JD",
    offers: [
      { title: "£12 off your first visit", ...TIFFIN_ROOM_PILOT },
      { title: "£8 off your return visit", ...TIFFIN_ROOM_PILOT },
    ],
  },
];

/** The partner id selects the logo, never the display name, so a renamed card keeps its logo. */
export const LEEDS_PARTNER_SHOWCASE: readonly ShowcasePartner[] = DEFINITIONS.map((partner) => {
  const logo = partnerLogo(partner.id);
  return logo ? { ...partner, logo } : partner;
});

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

/** A map search for the confirmed address; none until the partner's address is confirmed. */
export function directionsUrl(partner: Pick<ShowcasePartner, "name" | "address" | "postcode">): string | undefined {
  if (!partner.address) return undefined;
  const place = [partner.name, partner.address, partner.postcode].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

/** "Limited to 30 people", "For everyone", or nothing when the partner set neither. */
export function offerLimitLabel(offer: ShowcaseOffer): string | undefined {
  if (offer.limit) return `Limited to ${offer.limit.toLocaleString("en-GB")} people`;
  return offer.forEveryone ? "For everyone" : undefined;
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

export function isOfferRunning(offer: ShowcaseOffer, today: Pick<LondonMoment, "date" | "weekday">): boolean {
  return today.date >= SHOWCASE_OFFER_WINDOW.from
    && today.date <= SHOWCASE_OFFER_WINDOW.to
    && offer.days.includes(today.weekday);
}

/** At least one of the partner's offers can be used today. */
export function isOfferAvailable(partner: ShowcasePartner, today: Pick<LondonMoment, "date" | "weekday">): boolean {
  return partner.offers.some((offer) => isOfferRunning(offer, today));
}

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function periodsOn(partner: ShowcasePartner, day: Weekday): readonly OpeningPeriod[] {
  return (partner.hours ?? []).filter((period) => period.day === day).sort((a, b) => toMinutes(a.opens) - toMinutes(b.opens));
}

const clock = (time: string) => (time === "24:00" ? "midnight" : time);

/** "12:00–14:00, 17:00–22:00" or "Closed"; undefined when the partner's hours are not confirmed. */
export function hoursLabel(partner: ShowcasePartner, day: Weekday): string | undefined {
  if (!partner.hours?.length) return undefined;
  const periods = periodsOn(partner, day);
  return periods.length ? periods.map((period) => `${period.opens}–${clock(period.closes)}`).join(", ") : "Closed";
}

export type OpenStatus = { readonly open: boolean; readonly label: string };

/** "Open until 22:00", "Opens at 17:00" or "Closed today"; undefined without confirmed hours. */
export function openStatus(partner: ShowcasePartner, now: Pick<LondonMoment, "weekday" | "minutes">): OpenStatus | undefined {
  if (!partner.hours?.length) return undefined;
  const periods = periodsOn(partner, now.weekday);
  const current = periods.find((period) => now.minutes >= toMinutes(period.opens) && now.minutes < toMinutes(period.closes));
  if (current) return { open: true, label: `Open until ${clock(current.closes)}` };
  const next = periods.find((period) => now.minutes < toMinutes(period.opens));
  if (next) return { open: false, label: `Opens at ${next.opens}` };
  return { open: false, label: periods.length ? "Closed for today" : "Closed today" };
}
