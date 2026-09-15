import "server-only";

import { pointsActivity, rewardPartners, type PointsActivity, type RewardPartner } from "./catalogue";
import { getRewardsSnapshot, type LiveCatalogueOffer } from "./gateway";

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
  balance: { available: number; pending: number; confirmed: number };
  activity: readonly PointsActivity[];
  partners: readonly RewardPartner[];
  offers: readonly LiveCatalogueOffer[];
  journeys: readonly RewardJourneyView[];
};

function titleFromEvent(eventType: string): string {
  return eventType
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

export async function getRewardsViewModel(): Promise<RewardsViewModel> {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    return {
      mode: "preview",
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
    const partners: RewardPartner[] = snapshot.partners.map((partner) => {
      const primary = partner.locations.find((location) => location.primary) ?? partner.locations[0];
      const journey = journeys.find((item) => item.partnerId === partner.id && !item.completed);
      return {
        slug: partner.id,
        name: partner.name,
        category: partner.category,
        distance: "Nearby",
        area: primary ? `${primary.address}, ${primary.postcode}` : "Location available in the app",
        headline: partner.featuredOffer?.title ?? `Earn ${partner.pointsPerVisit.toLocaleString()} points per visit`,
        detail: partner.featuredOffer?.description ?? partner.description,
        points: partner.pointsPerVisit,
        tint: safeTint(partner.tint),
        repeatVisit: journey
          ? `${journey.title}: ${journey.visits} of ${journey.target} visits`
          : "More member journeys coming soon",
      };
    });
    const activity: PointsActivity[] = snapshot.activity.map((entry) => ({
      id: entry.id,
      title: titleFromEvent(entry.eventType),
      detail: `Ledger entry · ${titleFromEvent(entry.state)}`,
      date: displayDate(entry.createdAt),
      points: entry.deltaPoints,
      state: entry.state === "pending" ? "pending" : "confirmed",
    }));
    return {
      mode: "live",
      balance: snapshot.balance,
      activity,
      partners,
      offers: snapshot.offers,
      journeys,
    };
  } catch (error) {
    console.error("Rewards live data unavailable", error instanceof Error ? error.message : "unknown error");
    return {
      mode: "unavailable",
      balance: { available: 0, pending: 0, confirmed: 0 },
      activity: [],
      partners: [],
      offers: [],
      journeys: [],
    };
  }
}
