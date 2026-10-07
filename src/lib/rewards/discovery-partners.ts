import type { RewardPartner } from "./catalogue";
import { discoveryVenueCoordinates } from "./discovery-radius";
import { attachOfficialPartnerBrands } from "./official-partner-brands";

/** Venue-local weekly periods. Multiple periods and overnight closing are retained. */
export type CatalogueOpeningPeriod = Readonly<{ day: number; opens: string; closes: string }>;
export type PartnerVisitHours = {
  source: "partner" | "google";
  locationName?: string;
  weekdayDescriptions: readonly string[];
  openNow?: boolean;
};
export type MemberCataloguePartner = RewardPartner & {
  tags?: readonly string[];
  ownedOpeningHours?: readonly CatalogueOpeningPeriod[];
  ownedHoursLocationName?: string;
};

export type DiscoveryPartner = MemberCataloguePartner & {
  href: string;
  saveable: boolean;
  visitHours?: PartnerVisitHours;
};

/** Missing/invalid schedules are unknown, never coerced into a closed week. */
export function catalogueOpeningHours(value: unknown): CatalogueOpeningPeriod[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const periods: CatalogueOpeningPeriod[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return undefined;
    const { day, opens, closes } = entry;
    if (!Number.isInteger(day) || day < 0 || day > 6 || typeof opens !== "string" ||
        typeof closes !== "string" || !time.test(opens) ||
        !(time.test(closes) || closes === "24:00") || opens === closes) return undefined;
    periods.push({ day, opens, closes });
  }
  return periods;
}

/** Owned primary-venue hours take precedence; Google is used only without a schedule. */
export function partnerVisitHours(partner: Pick<MemberCataloguePartner, "ownedOpeningHours" | "ownedHoursLocationName" | "google">, now = new Date()): PartnerVisitHours | undefined {
  const periods = catalogueOpeningHours(partner.ownedOpeningHours);
  if (!periods?.length) {
    if (!partner.google || (partner.google.openNow === undefined && !partner.google.weekdayDescriptions.length)) return undefined;
    return {
      source: "google",
      weekdayDescriptions: partner.google.weekdayDescriptions,
      ...(partner.google.openNow !== undefined ? { openNow: partner.google.openNow } : {}),
    };
  }
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const result: PartnerVisitHours = {
    source: "partner",
    ...(partner.ownedHoursLocationName ? { locationName: partner.ownedHoursLocationName } : {}),
    weekdayDescriptions: [1, 2, 3, 4, 5, 6, 0].map((day) => {
      const daily = periods.filter((period) => period.day === day).sort((a, b) => a.opens.localeCompare(b.opens));
      return `${names[day]}: ${daily.length ? daily.map(({ opens, closes }) => `${opens}–${closes}${closes < opens ? " (next day)" : ""}`).join(", ") : "Closed"}`;
    }),
  };
  if (!Number.isFinite(now.getTime())) return result;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const day = names.indexOf(parts.find((part) => part.type === "weekday")!.value);
  const current = Number(parts.find((part) => part.type === "hour")!.value) * 60 + Number(parts.find((part) => part.type === "minute")!.value);
  result.openNow = periods.some((period) => {
    const opens = minute(period.opens), closes = minute(period.closes);
    return closes > opens
      ? period.day === day && current >= opens && current < closes
      : (period.day === day && current >= opens) || ((period.day + 1) % 7 === day && current < closes);
  });
  return result;
}

export function matchesDiscoveryQuery(partner: MemberCataloguePartner, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase("en-GB");
  return !needle || [partner.name, partner.category, partner.area, partner.headline, ...(partner.tags ?? [])]
    .join(" ").toLocaleLowerCase("en-GB").includes(needle);
}

function livePartner(partner: MemberCataloguePartner): DiscoveryPartner {
  const visitHours = partnerVisitHours(partner);
  return {
    ...partner,
    ...(partner.locations ? { locations: discoveryVenueCoordinates(partner.locations) } : {}),
    ...(visitHours ? { visitHours } : {}),
    href: `/app/partner/${partner.slug}`,
    saveable: true,
  };
}

/**
 * GCP is the sole publication authority. Never resurrect hidden, suspended or
 * unavailable records from the archived launch list, or join by display name.
 */
export function discoveryPartners(
  livePartners: readonly MemberCataloguePartner[],
): DiscoveryPartner[] {
  return attachOfficialPartnerBrands(livePartners).map(livePartner);
}
