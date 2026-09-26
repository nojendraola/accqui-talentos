import type { PartnerLogo } from "@/lib/rewards/partner-logos";
import {
  LEEDS_PARTNER_SHOWCASE,
  SHOWCASE_OFFER_WINDOW,
  findShowcasePartner,
  offerLimitLabel,
  partnerPath,
  type ShowcaseOffer,
  type ShowcasePartner,
} from "@/lib/rewards/partner-showcase";

// The offers the desk can hand out: every offer on the public partner
// showcase, with the terms written out in full. A voucher stores a snapshot of
// these fields when it is given, so a later edit here never changes what
// someone already received.

export const VOUCHER_VALID_UNTIL = SHOWCASE_OFFER_WINDOW.to;
export const VOUCHER_VALID_UNTIL_LABEL = "26 October 2026";

/**
 * How long the desk keeps a person's details, counted from the day they gave
 * them. Stated in the voucher email and the privacy notice. People emailed
 * before this went live on 26 September 2026 were told 26 November 2026.
 */
export const DESK_RETENTION_MONTHS = 12;

/** Accqui's own voucher rules, added to every partner offer's conditions. */
export const VOUCHER_RULES = "Show this voucher on paper or in the email, and mention Accqui before you pay. One voucher per offer per person. Single use, with no cash alternative.";

export type DeskOffer = {
  readonly key: string;
  readonly partnerId: string;
  readonly partnerName: string;
  readonly title: string;
  readonly limit?: number;
  readonly when?: string;
  readonly conditions: string;
  readonly terms: string;
  readonly where: string;
  readonly partnerPage: string;
  readonly website?: string;
};

export function offerSlug(title: string): string {
  return title.toLowerCase().replace(/£/g, "gbp").replace(/%/g, "pc").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function offerTerms(offer: ShowcaseOffer): string {
  return [
    offer.when ? `${offer.when}.` : undefined,
    offer.conditions,
    offerLimitLabel(offer) ? `${offerLimitLabel(offer)}.` : undefined,
    `Valid until ${VOUCHER_VALID_UNTIL_LABEL}.`,
    VOUCHER_RULES,
  ].filter(Boolean).join(" ");
}

function whereToRedeem(partner: ShowcasePartner): string {
  return partner.address ? `${partner.name}, ${partner.address} ${partner.postcode ?? ""}`.trim() : `${partner.name}, ${partner.area}`;
}

export const DESK_OFFERS: readonly DeskOffer[] = LEEDS_PARTNER_SHOWCASE.flatMap((partner) => partner.offers.map((offer) => ({
  key: `${partner.id}:${offerSlug(offer.title)}`,
  partnerId: partner.id,
  partnerName: partner.name,
  title: offer.title,
  ...(offer.limit ? { limit: offer.limit } : {}),
  ...(offer.when ? { when: offer.when } : {}),
  conditions: offer.conditions,
  terms: offerTerms(offer),
  where: whereToRedeem(partner),
  partnerPage: partnerPath(partner),
  ...(partner.link ? { website: partner.link.href } : {}),
})));

export function findDeskOffer(key: string): DeskOffer | undefined {
  return DESK_OFFERS.find((offer) => offer.key === key);
}

/**
 * When an offer can be used and its conditions, shown prominently on the pass.
 * Only while they still match the terms saved with the voucher: the saved
 * terms are what the person was given, so a later edit never shows beside them.
 */
export function passDetails(offerKey: string, savedTerms?: string): { when?: string; conditions: string } | undefined {
  const offer = findDeskOffer(offerKey);
  if (!offer || (savedTerms !== undefined && savedTerms !== offer.terms)) return undefined;
  return { ...(offer.when ? { when: offer.when } : {}), conditions: offer.conditions };
}

export type DeskPartner = {
  readonly id: string;
  readonly name: string;
  readonly where: string;
  readonly website?: string;
  readonly logo?: PartnerLogo;
};

/** A partner's redemption details by id, so a voucher still finds them after its offer is renamed or split. */
export function findDeskPartner(partnerId: string): DeskPartner | undefined {
  const partner = findShowcasePartner(partnerId);
  if (!partner) return undefined;
  return {
    id: partner.id,
    name: partner.name,
    where: whereToRedeem(partner),
    ...(partner.link ? { website: partner.link.href } : {}),
    ...(partner.logo ? { logo: partner.logo } : {}),
  };
}
