import "server-only";

import { pointsActivity, rewardPartners, type PointsActivity } from "./catalogue";
import { getRewardsCatalogue, getRewardsSnapshot, type LiveCatalogueOffer, type LiveCataloguePartner } from "./gateway";
import { discoveryVenueCoordinates } from "./discovery-radius";
import type { MemberCataloguePartner } from "./discovery-partners";
import { attachOfficialPartnerBrands } from "./official-partner-brands";

export type RewardJourneyView = {
  id: string;
  partnerId: string;
  partnerName: string;
  title: string;
  description: string;
  visits: number;
  target: number;
  completionBonus: number;
  endsAt: string;
  completed: boolean;
};

export type RewardsViewModel = {
  mode: "live" | "preview" | "unavailable";
  /** Separate from financial availability; a ledger outage must not hide the catalogue. */
  catalogueAvailable?: boolean;
  balance: { available: number; pending: number; confirmed: number };
  activity: readonly PointsActivity[];
  partners: readonly MemberCataloguePartner[];
  offers: readonly LiveCatalogueOffer[];
  journeys: readonly RewardJourneyView[];
};

const EVENT_TITLES: Record<string, string> = {
  rent_earn: "Rent reward",
  rent_evidence_earn: "Rent reward",
  partner_spend_earn: "Local purchase reward",
  journey_milestone_earn: "Journey bonus",
  referral_earn: "Referral reward",
  adjustment_earn: "Account adjustment",
  voucher_redeem: "Local reward voucher",
  gift_card_redeem: "Gift card",
  giveaway_entry_redeem: "Giveaway entry",
  loyalty_transfer_redeem: "Points transfer",
  event_ticket_redeem: "Archived purchase",
  reversal: "Correction",
  expiry_debit: "Points expired",
};

const STATE_LABELS: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  reversed: "Reversed",
};

function titleFromEvent(eventType: string): string {
  return EVENT_TITLES[eventType] ?? eventType
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function displayDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Recorded"
    : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(date);
}

function safeTint(value: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#d5e6ff";
}

function memberPartners(partners: readonly LiveCataloguePartner[], journeys: readonly RewardJourneyView[] = []): MemberCataloguePartner[] {
  return attachOfficialPartnerBrands(partners.map((partner) => {
    const primary = partner.locations.find((location) => location.primary) ?? partner.locations[0];
    const journey = journeys.find((item) => item.partnerId === partner.id && !item.completed);
    return {
      slug: partner.id,
      ...(partner.sourceKey ? { sourceKey: partner.sourceKey } : {}),
      name: partner.name,
      category: partner.category,
      tags: [...partner.tags],
      ...(primary?.openingHours !== undefined ? {
        ownedOpeningHours: primary.openingHours,
        ownedHoursLocationName: primary.name,
      } : {}),
      locations: discoveryVenueCoordinates(partner.locations),
      distance: primary ? primary.postcode.trim().split(/\s+/)[0] : "Local",
      area: primary ? `${primary.address}, ${primary.postcode}` : "Location unavailable",
      headline: partner.featuredOffer?.title ?? "View this business",
      detail: partner.description,
      points: partner.pointsPerVisit,
      tint: safeTint(partner.tint),
      repeatVisit: journey ? `${journey.title}: ${journey.visits} of ${journey.target} visits` : "More member journeys coming soon",
    };
  }));
}

export async function getRewardsViewModel(): Promise<RewardsViewModel> {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    return {
      mode: "preview",
      catalogueAvailable: true,
      balance: { available: 2_470, pending: 1_000, confirmed: 3_270 },
      activity: pointsActivity,
      partners: rewardPartners,
      offers: [],
      journeys: [],
    };
  }

  try {
    const snapshot = await getRewardsSnapshot();
    const journeys: RewardJourneyView[] = snapshot.journeys.map((journey) => ({
      id: journey.campaignId,
      partnerId: journey.partnerId,
      partnerName: journey.partnerName,
      title: journey.title,
      description: journey.description,
      visits: journey.visits,
      target: journey.target,
      completionBonus: journey.completionBonus,
      endsAt: journey.endsAt,
      completed: journey.completed,
    }));
    const partners = memberPartners(snapshot.partners, journeys);
    const activity: PointsActivity[] = snapshot.activity.map((entry) => ({
      id: entry.id,
      title: titleFromEvent(entry.eventType),
      detail: STATE_LABELS[entry.state] ?? titleFromEvent(entry.state),
      date: displayDate(entry.createdAt),
      points: entry.deltaPoints,
      state: entry.state === "pending" ? "pending" : "confirmed",
    }));
    return {
      mode: "live",
      catalogueAvailable: true,
      balance: snapshot.balance,
      activity,
      partners,
      offers: snapshot.offers,
      journeys,
    };
  } catch (error) {
    console.error("Rewards live data unavailable", error instanceof Error ? error.message : "unknown error");
    // React.cache reuses the catalogue read within this server render. Never
    // manufacture partners or balances when another snapshot domain fails.
    const catalogue = await getRewardsCatalogue().catch(() => null);
    return {
      mode: "unavailable",
      catalogueAvailable: catalogue !== null,
      balance: { available: 0, pending: 0, confirmed: 0 },
      activity: [],
      partners: catalogue ? memberPartners(catalogue.partners) : [],
      offers: catalogue?.offers ?? [],
      journeys: [],
    };
  }
}
