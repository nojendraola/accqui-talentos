import type { RewardPartner } from "./catalogue";
import { LEEDS_PARTNER_SHOWCASE, partnerPath, type ShowcasePartner } from "./partner-showcase";
import { discoveryVenueCoordinates } from "./discovery-radius";
import { APPROVED_PARTNER_IDENTITIES, attachOfficialPartnerBrands, partnerIdentityMap, type ApprovedPartnerIdentity } from "./official-partner-brands";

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

function publicPartner(partner: ShowcasePartner): DiscoveryPartner {
  const primaryOffer = partner.offers[0];
  const outwardCode = partner.postcode?.trim().split(/\s+/)[0] ?? "Leeds";
  return {
    slug: partner.id,
    name: partner.name,
    category: partner.category,
    distance: outwardCode,
    area: partner.address
      ? `${partner.address}${partner.postcode ? `, ${partner.postcode}` : ""}`
      : partner.area,
    headline: partner.offers.map((offer) => offer.title).join(" · "),
    detail: primaryOffer?.conditions ?? "See the published Accqui offer terms before visiting.",
    points: 0,
    tint: partner.tint,
    repeatVisit: "Open offer—mention Accqui before you pay.",
    ...(partner.logo ? {
      officialBrand: {
        key: partner.id,
        logoUrl: partner.logo.src,
        sourceUrl: partner.link?.href ?? partnerPath(partner),
      },
    } : {}),
    href: partnerPath(partner),
    saveable: false,
  };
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
 * The public launch catalogue contains open, merchant-funded offers, while the
 * governed API contains member/points partners. Discovery must not silently
 * lose a public launch partner just because its points record has not been
 * promoted yet. Only a reviewed stable UUID mapping can supersede a source
 * entry. A mapped UUID missing from this bounded API response gets no source
 * fallback or member action; absence does not establish withdrawal. Unmapped
 * source offers keep their public terms links and never gain member authority.
 */
export function discoveryPartners(
  livePartners: readonly MemberCataloguePartner[],
  showcase: readonly ShowcasePartner[] = LEEDS_PARTNER_SHOWCASE,
  identities: readonly ApprovedPartnerIdentity[] = APPROVED_PARTNER_IDENTITIES,
): DiscoveryPartner[] {
  const mapping = partnerIdentityMap(identities);
  const branded = attachOfficialPartnerBrands(livePartners, identities);
  const used = new Set<string>();
  const launchPartners = showcase.flatMap((publicEntry) => {
    const mappedId = [...mapping].find(([, sourceId]) => sourceId === publicEntry.id)?.[0];
    if (!mappedId) return [publicPartner(publicEntry)];
    const live = branded.find((candidate) => candidate.slug.toLowerCase() === mappedId);
    if (!live) return [];
    used.add(live.slug);
    return [livePartner(live)];
  });

  const additionalLivePartners = branded
    .filter((partner) => !used.has(partner.slug))
    .map(livePartner);

  return [...launchPartners, ...additionalLivePartners];
}
