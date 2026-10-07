import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { cache } from "react";
import {
  RewardsApiCredentialError,
  rewardsApiBearerCredential,
} from "./api-credential";
import { discoveryState, favouriteInput, favouriteState } from "./favourites";
import { type ConfirmedVisitCheckIn, visitCheckInInput } from "./visits";
import { validDiscoveryCoordinates } from "./discovery-radius";
import { catalogueOpeningHours, type CatalogueOpeningPeriod } from "./discovery-partners";
import { catalogueSourceKey } from "./catalogue-source-key";

export type LivePointsBalance = {
  available: number;
  pending: number;
  confirmed: number;
  asOf: string;
};

export type LiveRewardsMemberProfile = {
  /** Verified by Identity Platform; never sourced from a recruitment profile. */
  email: string | null;
  /** A safe label for the Rewards shell, derived from the verified email. */
  displayName: string;
};

export type LiveLedgerEntry = {
  id: string;
  eventType: string;
  deltaPoints: number;
  state: string;
  createdAt: string;
};

export type LiveCatalogueLocation = {
  id: string;
  name: string;
  address: string;
  postcode: string;
  primary: boolean;
  latitude?: number;
  longitude?: number;
  openingHours?: readonly CatalogueOpeningPeriod[];
};

export type LiveCatalogueOffer = {
  id: string;
  partnerId: string;
  partnerName: string;
  category: string;
  tint: string;
  title: string;
  description: string;
  type: "discount" | "cashback" | "gift" | "points_bonus";
  discountPercent?: number;
  pointsBonus?: number;
  cashbackPence?: number;
  pointsCost?: number;
  terms: string;
  validTo: string;
};

export type LiveCataloguePartner = {
  id: string;
  sourceKey?: string;
  name: string;
  category: string;
  description: string;
  tags: readonly string[];
  tint: string;
  pointsPerVisit: number;
  locations: readonly LiveCatalogueLocation[];
  featuredOffer?: LiveCatalogueOffer;
};

export type LiveJourney = {
  campaignId: string;
  partnerId: string;
  partnerName: string;
  title: string;
  description: string;
  visits: number;
  target: number;
  pointsPerVisit: number;
  completionBonus: number;
  endsAt: string;
  terms: string;
  completed: boolean;
  bonusAwarded: boolean;
};

export type RewardsSnapshot = {
  balance: LivePointsBalance;
  activity: readonly LiveLedgerEntry[];
  partners: readonly LiveCataloguePartner[];
  offers: readonly LiveCatalogueOffer[];
  journeys: readonly LiveJourney[];
};

export type OfferQuote = {
  offerId: string;
  partnerId: string;
  partnerName: string;
  title: string;
  description: string;
  terms: string;
  pointsCost: number;
  availablePoints: number;
  canAfford: boolean;
  voucherValidityMinutes: number;
  benefitSummary: string;
  restrictionsSummary: string;
  quoteToken: string;
};

export type MemberRedemption = {
  id: string;
  offerId: string;
  partnerId: string;
  partnerName: string;
  title: string;
  pointsCost: number;
  status: "reserved" | "revealed" | "redeemed" | "released" | "expired";
  reservedAt: string;
  reservationExpiresAt: string;
  voucherExpiresAt?: string;
  redeemedAt?: string;
};

export type RevealedMemberVoucher = MemberRedemption & {
  code: string;
  voucherExpiresAt: string;
};

export class RewardsGatewayError extends Error {
  readonly status?: number;
  /** Stable machine code from the Rewards API error body, never its message. */
  readonly code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "RewardsGatewayError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Read only the machine-readable `code` from a downstream error body. The
 * message is discarded: renter-facing copy is owned by the web, and a
 * downstream message may carry detail that must not reach the browser.
 */
async function downstreamCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === "string" && /^[a-z][a-z_]{2,47}$/.test(body.code) ? body.code : undefined;
  } catch {
    return undefined;
  }
}

export function isVisitCheckInEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_VISIT_CHECKIN_ENABLED === "true";
}

export function isRedemptionEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_REDEMPTIONS_ENABLED === "true";
}

function apiOrigin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new RewardsGatewayError("Rewards service is not configured");
  const url = new URL(raw);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new RewardsGatewayError("Rewards service must use HTTPS");
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new RewardsGatewayError("Rewards service URL is invalid");
  }
  return url.origin;
}

/**
 * The signed-in customer's own access token, for a server-to-server call made on
 * their behalf.
 *
 * Exported because Events needs exactly this and must not grow a second way of
 * establishing who the customer is. Two ways is one too many: the first time
 * they disagreed, one of them would be wrong about who owns an order.
 *
 * It is the token, and nothing else: no claims, no user object, no session.
 */
export const customerAccessToken = (): Promise<string> => rewardsAccessToken();

/**
 * Make sure the signed-in customer's Rewards membership exists, through the
 * SAME customer route every Rewards page already uses (`/v1/points/balance`
 * creates the member for this session's subject on first use). Once per
 * request.
 *
 * Events identifies a buyer by asking Rewards to LOOK UP that member and
 * never to create one, so a customer whose very first Accqui page is an event
 * could otherwise be refused before the Rewards layout had created it. This is
 * the existing creation path, keyed by the same identity: no second balance,
 * no link by email, nothing new.
 *
 * Best effort: if Rewards cannot answer, the Events call still goes ahead and
 * reports its own, honest outcome.
 */
export const ensureRewardsMembership = cache(async (): Promise<void> => {
  try {
    await rewardsGet("/v1/points/balance");
  } catch {
    // Deliberately ignored; see above.
  }
});

/**
 * Could not ask, as opposed to asked and was refused.
 *
 * `getClaims()` verifies a token against the identity authority's keys, so it
 * fails BOTH when the token is bad and when the authority cannot be reached.
 * Collapsing those into one answer is what sends a signed-in customer to a
 * sign-in page during an outage, where signing in cannot work either — the
 * loop this distinction exists to prevent.
 *
 * Identity Platform verification distinguishes an unavailable authority from
 * a rejected or missing session, preventing a misleading sign-in loop.
 */
const rewardsAccessToken = cache(async (): Promise<string> => {
  try {
    return await rewardsApiBearerCredential();
  } catch (error) {
    if (error instanceof RewardsApiCredentialError) {
      throw new RewardsGatewayError(
        error.reason === "unavailable"
          ? "The identity authority could not be reached"
          : "Rewards authentication is unavailable",
        error.reason === "unavailable" ? 503 : 401,
      );
    }
    throw error;
  }
});

async function rewardsGet(path: string): Promise<unknown> {
  if (!path.startsWith("/v1/") || path.includes("..")) {
    throw new RewardsGatewayError("Rewards path is invalid");
  }
  const token = await rewardsAccessToken();
  const response = await rewardsApiFetch(`${apiOrigin()}${path}`, {
    method: "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new RewardsGatewayError(
      response.status === 401 ? "Rewards session needs refreshing" : "Rewards service is unavailable",
      response.status,
      await downstreamCode(response),
    );
  }
  return response.json();
}

async function rewardsPost(path: string, body: unknown, idempotencyKey?: string): Promise<unknown> {
  if (!path.startsWith("/v1/") || path.includes("..")) {
    throw new RewardsGatewayError("Rewards path is invalid");
  }
  const token = await rewardsAccessToken();
  const response = await rewardsApiFetch(`${apiOrigin()}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json",
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new RewardsGatewayError(
      response.status === 401 ? "Rewards session needs refreshing" : "Reward could not be completed",
      response.status,
      await downstreamCode(response),
    );
  }
  return response.json();
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RewardsGatewayError(`Invalid ${name} response`);
  }
  return value as Record<string, unknown>;
}

export async function getMemberFavourites(): Promise<string[]> {
  return favouriteState.parse(await rewardsGet("/v1/catalogue/member-state")).favourites;
}

export async function getMemberDiscoveryState(): Promise<{ favourites: string[]; recents: { partnerId: string; viewedAt: string }[] }> {
  return discoveryState.parse(await rewardsGet("/v1/catalogue/member-state"));
}

/**
 * Prepare a best-effort "recently viewed" write. The session token is read
 * now (request scope) so the returned task can run after the response is sent.
 * It never throws: a failed write must not affect the page.
 */
export async function prepareRecentViewWrite(partnerId: string): Promise<() => Promise<void>> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(partnerId)) return async () => undefined;
  let token: string;
  let origin: string;
  try {
    token = await rewardsAccessToken();
    origin = apiOrigin();
  } catch {
    return async () => undefined;
  }
  return async () => {
    try {
      await rewardsApiFetch(`${origin}/v1/catalogue/recent-views/${partnerId}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      // Recently viewed is a convenience; never surface a failure.
    }
  };
}

export async function setMemberFavourite(input: unknown): Promise<{ partnerId: string; favourite: boolean }> {
  const value = favouriteInput.parse(input);
  const token = await rewardsAccessToken();
  const response = await rewardsApiFetch(`${apiOrigin()}/v1/catalogue/favourites/${value.partnerId}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ favourite: value.favourite }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new RewardsGatewayError("Unable to save favourite", response.status);
  const result = favouriteInput.parse(await response.json());
  if (result.partnerId !== value.partnerId || result.favourite !== value.favourite) {
    throw new RewardsGatewayError("Favourite acknowledgement mismatch");
  }
  return result;
}

export async function submitMemberVisitCheckIn(input: unknown): Promise<ConfirmedVisitCheckIn> {
  if (!isVisitCheckInEnabled()) throw new RewardsGatewayError("Visit check-in is disabled", 503);
  const value = visitCheckInInput.parse(input);
  const token = await rewardsAccessToken();
  const response = await rewardsApiFetch(`${apiOrigin()}/v1/visits/check-ins`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json",
      "idempotency-key": value.idempotencyKey,
    },
    body: JSON.stringify({ code: value.code }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new RewardsGatewayError("Unable to confirm visit", response.status);
  return parseConfirmedVisit(await response.json());
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || !value) throw new RewardsGatewayError(`Invalid ${name}`);
  return value;
}

function integer(value: unknown, name: string, minimum = 0): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum) {
    throw new RewardsGatewayError(`Invalid ${name}`);
  }
  return Number(value);
}

function boolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new RewardsGatewayError(`Invalid ${name}`);
  return value;
}

function parseConfirmedVisit(value: unknown): ConfirmedVisitCheckIn {
  const item = record(value, "visit check-in");
  if (item.status !== "confirmed") throw new RewardsGatewayError("Visit was not confirmed");
  const journeyValue = record(item.journey, "visit journey");
  const perVisitPoints = integer(item.perVisitPoints, "visit points");
  const bonusPoints = integer(item.bonusPoints, "visit bonus points");
  const totalPoints = integer(item.totalPoints, "visit total points");
  const visits = integer(journeyValue.visits, "journey visits");
  const target = integer(journeyValue.target, "journey target", 1);
  if (totalPoints !== perVisitPoints + bonusPoints || visits > target) {
    throw new RewardsGatewayError("Visit acknowledgement mismatch");
  }
  return {
    visitId: text(item.visitId, "visit id"),
    verifiedAt: text(item.verifiedAt, "visit timestamp"),
    perVisitPoints,
    bonusPoints,
    totalPoints,
    journey: {
      campaignId: text(journeyValue.campaignId, "journey id"),
      partnerId: text(journeyValue.partnerId, "journey partner id"),
      visits,
      target,
      completed: boolean(journeyValue.completed, "journey completion"),
      bonusAwarded: boolean(journeyValue.bonusAwarded, "journey bonus state"),
    },
  };
}

function list(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value)) throw new RewardsGatewayError(`Invalid ${name}`);
  return value;
}

function catalogueCopy(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || value.length > max) throw new RewardsGatewayError(`Invalid ${name}`);
  return value;
}

function parseOffer(value: unknown): LiveCatalogueOffer {
  const item = record(value, "offer");
  const type = text(item.type, "offer type");
  if (!["discount", "cashback", "gift", "points_bonus"].includes(type)) {
    throw new RewardsGatewayError("Invalid offer type");
  }
  return {
    id: text(item.id, "offer id"),
    partnerId: text(item.partnerId, "offer partner id"),
    partnerName: text(item.partnerName, "offer partner name"),
    category: text(item.category, "offer category"),
    tint: text(item.tint, "offer tint"),
    title: text(item.title, "offer title"),
    description: catalogueCopy(item.description, "offer description", 2_000),
    type: type as LiveCatalogueOffer["type"],
    ...(Number.isSafeInteger(item.discountPercent) ? { discountPercent: Number(item.discountPercent) } : {}),
    ...(Number.isSafeInteger(item.pointsBonus) ? { pointsBonus: Number(item.pointsBonus) } : {}),
    ...(Number.isSafeInteger(item.cashbackPence) ? { cashbackPence: Number(item.cashbackPence) } : {}),
    ...(Number.isSafeInteger(item.pointsCost) ? { pointsCost: Number(item.pointsCost) } : {}),
    terms: catalogueCopy(item.terms, "offer terms", 4_000),
    validTo: text(item.validTo, "offer expiry"),
  };
}

function parseBalance(value: unknown): LivePointsBalance {
  const item = record(value, "points balance");
  return {
    available: integer(item.available, "available points"),
    // PENDING IS SIGNED. It is the encumbered figure: an open Events points
    // hold is a NEGATIVE pending entry, which is how a hold reduces what can be
    // spent without touching the confirmed total. Requiring it to be >= 0
    // rejected the balance of every member holding one — and because one bad
    // field fails the whole snapshot, that surfaced as "— pts" AND an empty
    // partner list, for a member whose only crime was buying a ticket.
    //
    // Measured on staging: {"available":0,"pending":-2000,"confirmed":2000}.
    pending: integer(item.pending, "pending points", Number.MIN_SAFE_INTEGER),
    confirmed: integer(item.confirmed, "confirmed points"),
    asOf: text(item.asOf, "balance timestamp"),
  };
}

/**
 * Read the signed-in renter's Rewards profile boundary.
 *
 * The points endpoint is the existing member endpoint: it resolves (or creates
 * on first use) the authenticated Identity Platform subject against Cloud SQL.
 * The only personal value needed by the shell is supplied by the already
 * verified Identity Platform session. Recruitment `profiles` is deliberately
 * not consulted, so Careers and Rewards remain separate products.
 */
export async function getRewardsMemberProfile(identity: {
  readonly verifiedEmail?: string;
}): Promise<LiveRewardsMemberProfile> {
  await getRewardsBalance();
  const email = identity.verifiedEmail?.trim().toLowerCase() || null;
  const localPart = email?.split("@", 1)[0]?.trim();
  return {
    email,
    displayName: localPart || "Member",
  };
}

function parseActivity(value: unknown): LiveLedgerEntry[] {
  return list(record(value, "points activity").items, "points activity items").map((value) => {
    const item = record(value, "ledger entry");
    return {
      id: text(item.id, "ledger id"),
      eventType: text(item.eventType, "ledger event type"),
      deltaPoints: integer(item.deltaPoints, "ledger points", Number.MIN_SAFE_INTEGER),
      state: text(item.state, "ledger state"),
      createdAt: text(item.createdAt, "ledger timestamp"),
    };
  });
}

function parsePartners(value: unknown): LiveCataloguePartner[] {
  return list(record(value, "partner catalogue").items, "partners").map((value) => {
    const item = record(value, "partner");
    const locations = list(item.locations, "partner locations").map((locationValue) => {
      const location = record(locationValue, "partner location");
      const openingHours = catalogueOpeningHours(location.openingHours);
      return {
        id: text(location.id, "location id"),
        name: text(location.name, "location name"),
        address: text(location.address, "location address"),
        postcode: text(location.postcode, "location postcode"),
        primary: location.primary === true,
        ...(openingHours !== undefined ? { openingHours } : {}),
        // Keep venue coordinates only as a valid pair. Bad/missing coordinates
        // make distance unavailable, without hiding the partner or its offers.
        ...(validDiscoveryCoordinates(location) ? {
          latitude: location.latitude,
          longitude: location.longitude,
        } : {}),
      };
    });
    return {
      id: text(item.id, "partner id"),
      ...(catalogueSourceKey(item.sourceKey) ? { sourceKey: catalogueSourceKey(item.sourceKey) } : {}),
      name: text(item.name, "partner name"),
      category: text(item.category, "partner category"),
      description: catalogueCopy(item.description, "partner description", 1_000),
      tags: list(item.tags, "partner tags").filter((tag): tag is string => typeof tag === "string"),
      tint: text(item.tint, "partner tint"),
      pointsPerVisit: integer(item.pointsPerVisit, "points per visit"),
      locations,
      ...(item.featuredOffer ? { featuredOffer: parseOffer(item.featuredOffer) } : {}),
    };
  });
}

function parseOffers(value: unknown): LiveCatalogueOffer[] {
  return list(record(value, "offer catalogue").items, "offers").map(parseOffer);
}

function parseJourneys(value: unknown): LiveJourney[] {
  return list(record(value, "journeys").items, "journeys").map((value) => {
    const item = record(value, "journey");
    return {
      campaignId: text(item.campaignId, "journey id"),
      partnerId: text(item.partnerId, "journey partner id"),
      partnerName: text(item.partnerName, "journey partner name"),
      title: text(item.title, "journey title"),
      description: text(item.description, "journey description"),
      visits: integer(item.visits, "journey visits"),
      target: integer(item.target, "journey target", 1),
      pointsPerVisit: integer(item.pointsPerVisit, "journey points"),
      completionBonus: integer(item.completionBonus, "journey bonus"),
      endsAt: text(item.endsAt, "journey expiry"),
      terms: text(item.terms, "journey terms"),
      completed: item.completed === true,
      bonusAwarded: item.bonusAwarded === true,
    };
  });
}

function optionalText(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return text(value, name);
}

function parseRedemption(value: unknown): MemberRedemption {
  const item = record(value, "redemption");
  const status = text(item.status, "redemption status");
  if (!["reserved", "revealed", "redeemed", "released", "expired"].includes(status)) {
    throw new RewardsGatewayError("Invalid redemption status");
  }
  return {
    id: text(item.id, "redemption id"),
    offerId: text(item.offerId, "redemption offer id"),
    partnerId: text(item.partnerId, "redemption partner id"),
    partnerName: text(item.partnerName, "redemption partner name"),
    title: text(item.title, "redemption title"),
    pointsCost: integer(item.pointsCost, "redemption points", 1),
    status: status as MemberRedemption["status"],
    reservedAt: text(item.reservedAt, "redemption reserved timestamp"),
    reservationExpiresAt: text(item.reservationExpiresAt, "redemption reservation expiry"),
    ...(optionalText(item.voucherExpiresAt, "voucher expiry") ? { voucherExpiresAt: optionalText(item.voucherExpiresAt, "voucher expiry") } : {}),
    ...(optionalText(item.redeemedAt, "redemption timestamp") ? { redeemedAt: optionalText(item.redeemedAt, "redemption timestamp") } : {}),
  };
}

function parseOfferQuote(value: unknown): OfferQuote {
  const item = record(value, "offer quote");
  const quoteToken = text(item.quoteToken, "quote token");
  if (!/^[A-Za-z0-9_-]{43}$/.test(quoteToken)) throw new RewardsGatewayError("Invalid quote token");
  return {
    offerId: text(item.offerId, "quote offer id"),
    partnerId: text(item.partnerId, "quote partner id"),
    partnerName: text(item.partnerName, "quote partner name"),
    title: text(item.title, "quote title"),
    description: text(item.description, "quote description"),
    terms: text(item.terms, "quote terms"),
    pointsCost: integer(item.pointsCost, "quote points", 1),
    availablePoints: integer(item.availablePoints, "available points"),
    canAfford: boolean(item.canAfford, "quote affordability"),
    voucherValidityMinutes: integer(item.voucherValidityMinutes, "voucher validity", 2),
    benefitSummary: text(item.benefitSummary, "benefit summary"),
    restrictionsSummary: text(item.restrictionsSummary, "restrictions summary"),
    quoteToken,
  };
}

export async function getOfferQuote(offerId: string): Promise<OfferQuote> {
  if (!isRedemptionEnabled()) throw new RewardsGatewayError("Redemption is disabled", 503);
  if (!/^[0-9a-f-]{36}$/i.test(offerId)) throw new RewardsGatewayError("Offer is invalid", 400);
  const quote = parseOfferQuote(await rewardsGet(`/v1/offers/${offerId}/quote`));
  if (quote.offerId !== offerId) throw new RewardsGatewayError("Offer quote mismatch");
  return quote;
}

export async function reserveMemberOffer(input: {
  offerId: string;
  quoteToken: string;
  idempotencyKey: string;
}): Promise<MemberRedemption> {
  if (!isRedemptionEnabled()) throw new RewardsGatewayError("Redemption is disabled", 503);
  return parseRedemption(await rewardsPost(
    "/v1/redemptions",
    { offerId: input.offerId, quoteToken: input.quoteToken },
    input.idempotencyKey,
  ));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getMemberRedemption(redemptionId: string): Promise<MemberRedemption> {
  if (!isRedemptionEnabled()) throw new RewardsGatewayError("Redemption is disabled", 503);
  if (!UUID.test(redemptionId)) throw new RewardsGatewayError("Voucher is invalid", 404, "redemption_not_found");
  const redemption = parseRedemption(await rewardsGet(`/v1/redemptions/${redemptionId}`));
  if (redemption.id !== redemptionId) throw new RewardsGatewayError("Voucher mismatch");
  return redemption;
}

export async function revealMemberVoucher(redemptionId: string): Promise<RevealedMemberVoucher> {
  if (!isRedemptionEnabled()) throw new RewardsGatewayError("Redemption is disabled", 503);
  if (!UUID.test(redemptionId)) throw new RewardsGatewayError("Voucher is invalid", 404, "redemption_not_found");
  const value = await rewardsPost(`/v1/redemptions/${redemptionId}/reveal`, {});
  const redemption = parseRedemption(value);
  const item = record(value, "revealed voucher");
  const code = text(item.code, "voucher code");
  const voucherExpiresAt = text(item.voucherExpiresAt, "voucher expiry");
  if (code.length < 8 || code.length > 64 || redemption.id !== redemptionId) {
    throw new RewardsGatewayError("Invalid revealed voucher");
  }
  return { ...redemption, code, voucherExpiresAt };
}

export async function getMemberRedemptions(): Promise<MemberRedemption[]> {
  if (!isRedemptionEnabled()) return [];
  return list(record(await rewardsGet("/v1/redemptions"), "redemptions").items, "redemptions").map(parseRedemption);
}

export const getRewardsBalance = cache(async (): Promise<LivePointsBalance> =>
  parseBalance(await rewardsGet("/v1/points/balance"))
);

/** Never silently truncate a published catalogue at its first page. */
async function cataloguePages<T extends { id: string }>(path: string, parse: (value: unknown) => T[]): Promise<T[]> {
  const items: T[] = [];
  const identities = new Set<string>();
  const cursors = new Set<string>();
  let next: string | undefined = `${path}?limit=50`;
  for (let page = 0; next && page < 20; page += 1) {
    const body = record(await rewardsGet(next), "catalogue page");
    if (list(body.items, "catalogue items").length > 50) throw new RewardsGatewayError("Catalogue page exceeds limit");
    for (const item of parse(body)) {
      if (!UUID.test(item.id) || identities.has(item.id)) throw new RewardsGatewayError("Catalogue identity repeated or invalid");
      identities.add(item.id);
      items.push(item);
    }
    const cursor = body.nextCursor;
    if (cursor === undefined || cursor === null) { next = undefined; break; }
    if (typeof cursor !== "string" || !UUID.test(cursor) || cursors.has(cursor)) throw new RewardsGatewayError("Invalid catalogue cursor");
    cursors.add(cursor);
    next = `${path}?limit=50&after=${encodeURIComponent(cursor)}`;
  }
  if (next) throw new RewardsGatewayError("Catalogue exceeds safe page limit");
  return items;
}

export const getRewardsCatalogue = cache(async (): Promise<Pick<RewardsSnapshot, "partners" | "offers">> => {
  const [partners, offers] = await Promise.all([
    cataloguePages("/v1/catalogue/partners", parsePartners),
    cataloguePages("/v1/catalogue/offers", parseOffers),
  ]);
  const keys = partners.flatMap((partner) => partner.sourceKey ? [partner.sourceKey] : []);
  if (new Set(keys).size !== keys.length) throw new RewardsGatewayError("Catalogue source identity repeated");
  return { partners, offers };
});

export const getRewardsSnapshot = cache(async (): Promise<RewardsSnapshot> => {
  const [balance, activity, catalogue, journeys] = await Promise.all([
    getRewardsBalance(),
    rewardsGet("/v1/points/activity"),
    getRewardsCatalogue(),
    rewardsGet("/v1/visits/journeys"),
  ]);
  return {
    balance,
    activity: parseActivity(activity),
    partners: catalogue.partners,
    offers: catalogue.offers,
    journeys: parseJourneys(journeys),
  };
});
