import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { cache } from "react";
import { z } from "zod";
import type { OfficialPartnerBrand } from "./catalogue";
import { cataloguePartnerBrand } from "./official-partner-brands";
import { catalogueSourceKey } from "./catalogue-source-key";
import { catalogueOpeningHours, type CatalogueOpeningPeriod } from "./discovery-partners";

const uuid = z.string().uuid();
const sourceLocation = z.object({
  id: uuid,
  name: z.string().min(1).max(200),
  address: z.string().min(1).max(500),
  postcode: z.string().min(2).max(12),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  primary: z.boolean(),
  openingHours: z.array(z.object({
    day: z.number().int().min(0).max(6),
    opens: z.string(),
    closes: z.string(),
  })).max(42).default([]),
});
const sourceOffer = z.object({
  id: uuid,
  partnerId: uuid,
  partnerName: z.string().min(1).max(200),
  category: z.string().min(1).max(120),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  title: z.string().min(1).max(200),
  description: z.string().max(2_000),
  type: z.enum(["discount", "cashback", "gift", "points_bonus"]),
  discountPercent: z.number().int().min(1).max(100).optional(),
  pointsBonus: z.number().int().positive().optional(),
  cashbackPence: z.number().int().positive().optional(),
  pointsCost: z.number().int().positive().optional(),
  terms: z.string().max(4_000),
  validTo: z.string(),
  voucherValidityMinutes: z.number().int().min(2).max(60),
});
const sourcePartner = z.object({
  id: uuid,
  sourceKey: z.string().max(80).optional(),
  name: z.string().min(1).max(200),
  category: z.string().min(1).max(120),
  description: z.string().max(1_000),
  tags: z.array(z.string().min(1).max(40)).max(20),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  pointsPerVisit: z.number().int().min(0),
  locations: z.array(sourceLocation).max(20),
  featuredOffer: sourceOffer.optional(),
});
const partnerResponse = z.object({ items: z.array(sourcePartner).max(50), nextCursor: uuid.optional() });
const offerResponse = z.object({ items: z.array(sourceOffer).max(50), nextCursor: uuid.optional() });

export type PublicCatalogueLocation = {
  id?: string; name: string; area: string; primary: boolean;
  address?: string; postcode?: string; openingHours?: readonly CatalogueOpeningPeriod[];
};
export type PublicCatalogueOffer = {
  id: string;
  partnerId: string;
  partnerName: string;
  category: string;
  tint: string;
  title: string;
  type: "discount" | "cashback" | "gift" | "points_bonus";
  description?: string;
  terms?: string;
  validTo?: string;
  pointsCost?: number;
  discountPercent?: number;
  pointsBonus?: number;
  cashbackPence?: number;
  voucherValidityMinutes?: number;
};
export type PublicCataloguePartner = {
  id: string;
  sourceKey?: string;
  name: string;
  category: string;
  tint: string;
  description?: string;
  tags?: readonly string[];
  locations: readonly PublicCatalogueLocation[];
  offers: readonly PublicCatalogueOffer[];
  officialBrand?: OfficialPartnerBrand;
};
export type PublicCatalogue = {
  partners: readonly PublicCataloguePartner[];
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
const MAX_PUBLIC_PAGES = 20;

function apiOrigin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new Error("Rewards service is not configured");
  const url = new URL(raw);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") throw new Error("Rewards service must use HTTPS");
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Rewards service URL is invalid");
  return url.origin;
}

function broadArea(postcode: string): string {
  return postcode.trim().split(/\s+/)[0]?.toUpperCase() ?? "Local area";
}

function safeOffer(value: z.infer<typeof sourceOffer>): PublicCatalogueOffer {
  return {
    id: value.id,
    partnerId: value.partnerId,
    partnerName: value.partnerName,
    category: value.category,
    tint: value.tint,
    title: value.title,
    type: value.type,
    description: value.description,
    terms: value.terms,
    validTo: value.validTo,
    ...(value.pointsCost !== undefined ? { pointsCost: value.pointsCost } : {}),
    ...(value.discountPercent !== undefined ? { discountPercent: value.discountPercent } : {}),
    ...(value.pointsBonus !== undefined ? { pointsBonus: value.pointsBonus } : {}),
    ...(value.cashbackPence !== undefined ? { cashbackPence: value.cashbackPence } : {}),
    voucherValidityMinutes: value.voucherValidityMinutes,
  };
}

function preparePartner(value: z.infer<typeof sourcePartner>, offers: readonly z.infer<typeof sourceOffer>[]): PublicCataloguePartner {
  const sourceKey = catalogueSourceKey(value.sourceKey);
  const officialBrand = cataloguePartnerBrand(sourceKey);
  return {
    id: value.id,
    ...(sourceKey ? { sourceKey } : {}),
    name: value.name,
    category: value.category,
    tint: value.tint,
    description: value.description,
    tags: value.tags,
    locations: value.locations.map((location) => ({
      id: location.id,
      name: location.name,
      area: broadArea(location.postcode),
      primary: location.primary,
      address: location.address,
      postcode: location.postcode,
      openingHours: catalogueOpeningHours(location.openingHours),
    })),
    offers: offers.filter((offer) => offer.partnerId === value.id).map(safeOffer),
    ...(officialBrand ? { officialBrand } : {}),
  };
}

async function publicGet(path: string, fetcher: Fetcher): Promise<Response> {
  if (!path.startsWith("/v1/public/catalogue/") || path.includes("..")) throw new Error("Public catalogue path is invalid");
  return rewardsApiFetch(`${apiOrigin()}${path}`, {
    method: "GET",
    headers: { accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  }, fetcher);
}

async function collectPublicPages<T>(path: string, schema: z.ZodType<{ items: T[]; nextCursor?: string }>, fetcher: Fetcher): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let nextPath: string | undefined = path;
  for (let page = 0; nextPath && page < MAX_PUBLIC_PAGES; page += 1) {
    const response = await publicGet(nextPath, fetcher);
    if (!response.ok) throw new Error("Public catalogue is unavailable");
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) throw new Error("Public catalogue response is invalid");
    items.push(...parsed.data.items);
    const cursor = parsed.data.nextCursor;
    if (!cursor) return items;
    if (seen.has(cursor)) throw new Error("Public catalogue cursor repeated");
    seen.add(cursor);
    nextPath = `${path}&after=${encodeURIComponent(cursor)}`;
  }
  if (nextPath) throw new Error("Public catalogue exceeded its safe page limit");
  return items;
}

export async function listPublicPartners(fetcher: Fetcher = fetch, now: Date = new Date()): Promise<PublicCatalogueResult> {
  void now;
  try {
    const [partners, offers] = await Promise.all([
      collectPublicPages("/v1/public/catalogue/partners?limit=50", partnerResponse, fetcher),
      collectPublicPages("/v1/public/catalogue/offers?limit=50", offerResponse, fetcher),
    ]);
    const safePartners = partners.map((partner) => preparePartner(partner, offers));
    if (new Set(safePartners.map((partner) => partner.id)).size !== safePartners.length ||
        new Set(offers.map((offer) => offer.id)).size !== offers.length) throw new Error("Catalogue identity repeated");
    const keys = safePartners.flatMap((partner) => partner.sourceKey ? [partner.sourceKey] : []);
    if (new Set(keys).size !== keys.length) throw new Error("Catalogue source identity repeated");
    return safePartners.length ? { state: "ready", partners: safePartners } : { state: "empty", partners: [] };
  } catch {
    return { state: "unavailable" };
  }
}

export async function getPublicCatalogue(fetcher: Fetcher = fetch): Promise<PublicCatalogue> {
  const result = await listPublicPartners(fetcher);
  if (result.state === "unavailable") throw new Error("Public catalogue is unavailable");
  if (result.state === "empty") return { partners: [], offers: [] };
  return { partners: result.partners, offers: result.partners.flatMap((partner) => partner.offers) };
}

export async function findPublicPartner(partnerId: string, fetcher: Fetcher = fetch, now: Date = new Date()): Promise<PublicPartnerResult> {
  void now;
  if (!uuid.safeParse(partnerId).success) {
    if (!catalogueSourceKey(partnerId)) return { state: "not_found" };
    const catalogue = await listPublicPartners(fetcher);
    if (catalogue.state === "unavailable") return { state: "unavailable" };
    const partner = catalogue.partners.find((item) => item.sourceKey === partnerId);
    return partner ? { state: "ready", partner } : { state: "not_found" };
  }
  try {
    const [partnerResult, offers] = await Promise.all([
      publicGet(`/v1/public/catalogue/partners/${encodeURIComponent(partnerId)}`, fetcher),
      collectPublicPages(`/v1/public/catalogue/offers?limit=50&partnerId=${encodeURIComponent(partnerId)}`, offerResponse, fetcher),
    ]);
    if (partnerResult.status === 404) return { state: "not_found" };
    if (!partnerResult.ok) return { state: "unavailable" };
    const parsed = sourcePartner.safeParse(await partnerResult.json());
    if (!parsed.success || parsed.data.id !== partnerId) return { state: "unavailable" };
    if (offers.some((offer) => offer.partnerId !== partnerId) ||
        new Set(offers.map((offer) => offer.id)).size !== offers.length) return { state: "unavailable" };
    return { state: "ready", partner: preparePartner(parsed.data, offers) };
  } catch {
    return { state: "unavailable" };
  }
}

export const getPublicPartner = cache((partnerId: string) => findPublicPartner(partnerId));

export function publicPartnerHref(partner: Pick<PublicCataloguePartner, "id">): string {
  if (!uuid.safeParse(partner.id).success) throw new Error("Invalid catalogue identity");
  return `/rent-rewards/partners/${encodeURIComponent(partner.id)}`;
}
