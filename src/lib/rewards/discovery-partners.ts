import type { RewardPartner } from "./catalogue";
import { LEEDS_PARTNER_SHOWCASE, partnerPath, type ShowcasePartner } from "./partner-showcase";
import { discoveryVenueCoordinates } from "./discovery-radius";

export type DiscoveryPartner = RewardPartner & {
  href: string;
  saveable: boolean;
};

function identity(value: string): string {
  return value.toLocaleLowerCase("en-GB").replace(/[^a-z0-9]+/g, "");
}

function isSamePartner(live: RewardPartner, showcase: ShowcasePartner): boolean {
  return live.officialBrand?.key === showcase.id || identity(live.name) === identity(showcase.name);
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

function livePartner(partner: RewardPartner): DiscoveryPartner {
  return {
    ...partner,
    ...(partner.locations ? { locations: discoveryVenueCoordinates(partner.locations) } : {}),
    href: `/app/partner/${partner.slug}`,
    saveable: true,
  };
}

/**
 * The public launch catalogue contains open, merchant-funded offers, while the
 * governed API contains member/points partners. Discovery must not silently
 * lose a public launch partner just because its points record has not been
 * promoted yet. A matching live record wins so favourites and member actions
 * retain their UUID-backed API contract; otherwise the public offer links to
 * its published terms and remains explicitly non-redeemable with points.
 */
export function discoveryPartners(
  livePartners: readonly RewardPartner[],
  showcase: readonly ShowcasePartner[] = LEEDS_PARTNER_SHOWCASE,
): DiscoveryPartner[] {
  const used = new Set<string>();
  const launchPartners = showcase.map((publicEntry) => {
    const live = livePartners.find((candidate) => isSamePartner(candidate, publicEntry));
    if (!live) return publicPartner(publicEntry);
    used.add(live.slug);
    return livePartner(live);
  });

  const additionalLivePartners = livePartners
    .filter((partner) => !used.has(partner.slug))
    .map(livePartner);

  return [...launchPartners, ...additionalLivePartners];
}
