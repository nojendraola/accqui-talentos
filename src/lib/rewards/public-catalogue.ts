import "server-only";

import { cache } from "react";
import { z } from "zod";
import type { OfficialPartnerBrand } from "./catalogue";
import { officialPartnerBrand } from "./official-partner-brands";

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const openingHours = z.object({
  day: z.number().int().min(0).max(6),
  opens: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  closes: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
const publicLocation = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(300),
  postcode: z.string().trim().min(2).max(16),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  primary: z.boolean(),
  openingHours: z.array(openingHours).max(14).default([]),
});

const publicOffer = z.object({
  id: uuid,
  partnerId: uuid,
  partnerName: z.string().trim().min(1).max(160),
  category: z.string().trim().min(1).max(100),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().min(1).max(500),
  type: z.enum(["discount", "cashback", "gift", "points_bonus"]),
  discountPercent: z.number().int().min(1).max(100).optional(),
  pointsBonus: z.number().int().positive().optional(),
  cashbackPence: z.number().int().positive().optional(),
  pointsCost: z.number().int().positive().optional(),
  terms: z.string().trim().min(1).max(2_000),
  validTo: isoDate,
  voucherValidityMinutes: z.number().int().min(2).max(60),
});

const publicPartner = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(160),
  category: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(1_000),
  tags: z.array(z.string().trim().min(1).max(60)).max(20),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  pointsPerVisit: z.number().int().min(0),
  locations: z.array(publicLocation).max(20),
  featuredOffer: publicOffer.optional(),
});

const publicCatalogueResponse = z.object({
  items: z.array(publicPartner).max(50),
  nextCursor: uuid.optional(),
});
const publicOfferResponse = z.object({
  items: z.array(publicOffer).max(50),
  nextCursor: uuid.optional(),
});

export type PublicCatalogueLocation = z.infer<typeof publicLocation>;
export type PublicCatalogueOffer = z.infer<typeof publicOffer>;
export type PublicCataloguePartner = z.infer<typeof publicPartner> & {
  officialBrand?: OfficialPartnerBrand;
  offers: readonly PublicCatalogueOffer[];
};

export type PublicCatalogueResult =
  | { state: "ready"; partners: readonly PublicCataloguePartner[] }
  | { state: "empty"; partners: readonly [] }
  | { state: "unavailable" };

export type PublicPartnerResult =
  | { state: "ready"; partner: PublicCataloguePartner }
  | { state: "not_found" }
  | { state: "unavailable" };

type Fetcher = typeof fetch;

function apiOrigin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new Error("Rewards service is not configured");
  const url = new URL(raw);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("Rewards service must use HTTPS");
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Rewards service URL is invalid");
  }
  return url.origin;
}

function preparePartner(
  value: z.infer<typeof publicPartner>,
  offers: readonly PublicCatalogueOffer[],
): PublicCataloguePartner {
  const officialBrand = officialPartnerBrand(value.name);
  return {
    ...value,
    offers: offers.filter((offer) => offer.partnerId === value.id),
    ...(officialBrand ? { officialBrand } : {}),
  };
}

async function publicGet(path: string, fetcher: Fetcher): Promise<Response> {
  if (!path.startsWith("/v1/public/catalogue/") || path.includes("..")) {
    throw new Error("Public catalogue path is invalid");
  }
  return fetcher(`${apiOrigin()}${path}`, {
    method: "GET",
    headers: { accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
}

/**
 * Read-only, anonymous catalogue boundary.
 *
 * This deliberately does not reuse the member catalogue gateway. The browser
 * sends no token and the web server sends no service credential. Until the
 * Rewards API implements this explicit publication-only contract, the public
 * UI remains available but fails closed with an honest unavailable state.
 */
export async function listPublicPartners(
  fetcher: Fetcher = fetch,
  now: Date = new Date(),
): Promise<PublicCatalogueResult> {
  void now;
  try {
    const [partnerResponse, offerResponse] = await Promise.all([
      publicGet("/v1/public/catalogue/partners?limit=50", fetcher),
      publicGet("/v1/public/catalogue/offers?limit=50", fetcher),
    ]);
    if (!partnerResponse.ok || !offerResponse.ok) return { state: "unavailable" };
    const parsedPartners = publicCatalogueResponse.safeParse(await partnerResponse.json());
    const parsedOffers = publicOfferResponse.safeParse(await offerResponse.json());
    if (!parsedPartners.success || !parsedOffers.success) return { state: "unavailable" };
    const partners = parsedPartners.data.items.map((partner) => preparePartner(partner, parsedOffers.data.items));
    return partners.length ? { state: "ready", partners } : { state: "empty", partners: [] };
  } catch {
    return { state: "unavailable" };
  }
}

export async function findPublicPartner(
  partnerId: string,
  fetcher: Fetcher = fetch,
  now: Date = new Date(),
): Promise<PublicPartnerResult> {
  void now;
  if (!uuid.safeParse(partnerId).success) return { state: "not_found" };
  try {
    const [partnerResponse, offerResponse] = await Promise.all([
      publicGet(`/v1/public/catalogue/partners/${encodeURIComponent(partnerId)}`, fetcher),
      publicGet(`/v1/public/catalogue/offers?limit=50&partnerId=${encodeURIComponent(partnerId)}`, fetcher),
    ]);
    if (partnerResponse.status === 404) return { state: "not_found" };
    if (!partnerResponse.ok || !offerResponse.ok) return { state: "unavailable" };
    const parsedPartner = publicPartner.safeParse(await partnerResponse.json());
    const parsedOffers = publicOfferResponse.safeParse(await offerResponse.json());
    if (!parsedPartner.success || !parsedOffers.success || parsedPartner.data.id !== partnerId) {
      return { state: "unavailable" };
    }
    return { state: "ready", partner: preparePartner(parsedPartner.data, parsedOffers.data.items) };
  } catch {
    return { state: "unavailable" };
  }
}

export const getPublicPartner = cache((partnerId: string) => findPublicPartner(partnerId));
