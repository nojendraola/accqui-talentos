import type { DiscoveryCoordinates } from "./discovery-radius";

export type RewardPartner = {
  slug: string;
  sourceKey?: string;
  name: string;
  category: string;
  distance: string;
  area: string;
  headline: string;
  detail: string;
  points: number;
  tint: string;
  repeatVisit: string;
  officialBrand?: OfficialPartnerBrand;
  google?: GooglePlaceEnrichment;
  /** Validated public business venues only; never a member/home location. */
  locations?: readonly DiscoveryCoordinates[];
};

export type OfficialPartnerBrand = {
  key: string;
  logoUrl?: string;
  sourceUrl: string;
};

export type GooglePlaceAttribution = {
  displayName: string;
  uri: string;
};

export type GooglePlacePhoto = {
  url: string;
  attributions: readonly GooglePlaceAttribution[];
};

export type GooglePlaceReview = {
  authorName: string;
  authorUri: string;
  rating: number;
  relativeTime: string;
  text: string;
  googleMapsUri?: string;
};

export type GooglePlaceEnrichment = {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  phone?: string;
  websiteUri?: string;
  googleMapsUri: string;
  primaryType?: string;
  priceLevel?: string;
  rating?: number;
  userRatingCount?: number;
  openNow?: boolean;
  weekdayDescriptions: readonly string[];
  serviceOptions: readonly string[];
  accessibilityOptions: readonly string[];
  photoUrl?: string;
  photoAttributions: readonly GooglePlaceAttribution[];
  photos: readonly GooglePlacePhoto[];
  reviews: readonly GooglePlaceReview[];
};

export type PointsActivity = {
  id: string;
  title: string;
  detail: string;
  date: string;
  points: number;
  state: "confirmed" | "pending";
};

export const rewardPartners: RewardPartner[] = [
  {
    slug: "roslyns-coffee",
    name: "Roslyn's Coffee",
    category: "Coffee",
    distance: "4 min walk",
    area: "Leicester city centre",
    headline: "Any coffee for £2",
    detail: "Use 300 points. One reward per member each week.",
    points: 150,
    tint: "#f0a36c",
    repeatVisit: "Visit 4 times this month and earn 500 bonus points",
  },
  {
    slug: "north-star-cinema",
    name: "North Star Cinema",
    category: "Things to do",
    distance: "12 min walk",
    area: "Cultural Quarter",
    headline: "12% off Friday evenings",
    detail: "All standard tickets. Earn points on full-price visits too.",
    points: 200,
    tint: "#86b8ff",
    repeatVisit: "See 3 films in 60 days and earn 750 bonus points",
  },
  {
    slug: "green-room-kitchen",
    name: "Green Room Kitchen",
    category: "Food",
    distance: "9 min walk",
    area: "Clarendon Park",
    headline: "20% off your first order",
    detail: "Dine-in, Monday to Thursday. Maximum saving £8.",
    points: 120,
    tint: "#a7d7a0",
    repeatVisit: "Come back twice in 30 days and unlock a free side",
  },
  {
    slug: "studio-thirty-eight",
    name: "Studio Thirty Eight",
    category: "Wellbeing",
    distance: "1.2 miles",
    area: "West End",
    headline: "First class free",
    detail: "Yoga, pilates or mobility. New local members only.",
    points: 180,
    tint: "#d8b4fe",
    repeatVisit: "Complete 5 classes in 45 days and earn 600 points",
  },
  {
    slug: "paper-and-ink",
    name: "Paper & Ink",
    category: "Shopping",
    distance: "7 min walk",
    area: "The Lanes",
    headline: "10% off stationery",
    detail: "Show your Accqui membership card before paying.",
    points: 80,
    tint: "#ffd166",
    repeatVisit: "Spend locally 3 times and unlock 300 bonus points",
  },
  {
    slug: "cycle-yard",
    name: "The Cycle Yard",
    category: "Services",
    distance: "1.8 miles",
    area: "Belgrave",
    headline: "£10 off a bike service",
    detail: "Valid on standard and full services over £35.",
    points: 250,
    tint: "#7dd3c7",
    repeatVisit: "Service plus one return visit earns 400 points",
  },
];

export const pointsActivity: PointsActivity[] = [
  {
    id: "act-rent-sep",
    title: "September rent confirmed",
    detail: "Rent reward · verified document",
    date: "10 Sep",
    points: 1000,
    state: "confirmed",
  },
  {
    id: "act-roslyns",
    title: "Roslyn's Coffee visit",
    detail: "Partner visit · Leicester",
    date: "8 Sep",
    points: 150,
    state: "confirmed",
  },
  {
    id: "act-green-room",
    title: "Green Room return journey",
    detail: "1 of 2 visits complete",
    date: "6 Sep",
    points: 120,
    state: "confirmed",
  },
  {
    id: "act-rent-review",
    title: "Rent evidence under review",
    detail: "Usually checked within two working days",
    date: "Today",
    points: 1000,
    state: "pending",
  },
];

export const rewardsAdminSections = {
  overview: {
    title: "Rewards command centre",
    description: "A single operational view of members, partner funding, redemptions and points liability.",
  },
  partners: {
    title: "Partners",
    description: "Review applications, approve locations and control consumer publication independently.",
  },
  offers: {
    title: "Offers & journeys",
    description: "Govern merchant-funded discounts, repeat-visit campaigns and completion bonuses.",
  },
  ledger: {
    title: "Points ledger",
    description: "Inspect append-only entries, state transitions, idempotency and member balances.",
  },
  redemptions: {
    title: "Redemptions",
    description: "Monitor voucher reservations, reveals, validations, expiries and reversals.",
  },
  rent: {
    title: "Rent verification",
    description: "Review renter-submitted evidence and approve eligible monthly awards.",
  },
  fraud: {
    title: "Risk queue",
    description: "Resolve velocity, duplicate-activity and suspicious-redemption signals.",
  },
  economics: {
    title: "Reward economics",
    description: "Track funded points, reserved liability, realised value and breakage.",
  },
  content: {
    title: "Discovery content",
    description: "Curate collections, neighbourhood guides and featured partner stories.",
  },
  audit: {
    title: "Rewards audit",
    description: "Trace every privileged decision and financial state change.",
  },
} as const;
