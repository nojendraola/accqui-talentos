import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { GooglePlaceEnrichment, RewardPartner } from "./catalogue";
import { attachOfficialPartnerBrands } from "./official-partner-brands";

const PLACES_ORIGIN = "https://places.googleapis.com";
const TEXT_SEARCH_PATH = "/v1/places:searchText";
const PHOTO_NAME = /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/;
const MAX_PARTNERS_PER_PAGE = 24;

const attribution = z.object({
  displayName: z.string().min(1).max(200),
  uri: z.string().url().refine((value) => value.startsWith("https://")),
});

const place = z.object({
  id: z.string().min(1).max(300),
  displayName: z.object({ text: z.string().min(1).max(300) }),
  formattedAddress: z.string().min(1).max(500),
  nationalPhoneNumber: z.string().max(100).optional(),
  websiteUri: z.string().url().optional(),
  googleMapsUri: z.string().url(),
  primaryTypeDisplayName: z.object({ text: z.string().min(1).max(200) }).optional(),
  priceLevel: z.string().max(80).optional(),
  businessStatus: z.string().max(80).optional(),
  rating: z.number().min(0).max(5).optional(),
  userRatingCount: z.number().int().nonnegative().optional(),
  currentOpeningHours: z.object({ openNow: z.boolean().optional() }).optional(),
  regularOpeningHours: z.object({ weekdayDescriptions: z.array(z.string().max(240)).max(7).optional() }).optional(),
  photos: z.array(z.object({
    name: z.string().regex(PHOTO_NAME),
    authorAttributions: z.array(attribution).max(10).optional(),
  })).max(10).optional(),
  reviews: z.array(z.object({
    authorAttribution: attribution,
    rating: z.number().min(0).max(5),
    relativePublishTimeDescription: z.string().min(1).max(100),
    text: z.object({ text: z.string().min(1).max(4_000) }),
    googleMapsUri: z.string().url().optional(),
  })).max(5).optional(),
  accessibilityOptions: z.object({
    wheelchairAccessibleEntrance: z.boolean().optional(),
    wheelchairAccessibleParking: z.boolean().optional(),
    wheelchairAccessibleRestroom: z.boolean().optional(),
    wheelchairAccessibleSeating: z.boolean().optional(),
  }).optional(),
  allowsDogs: z.boolean().optional(),
  curbsidePickup: z.boolean().optional(),
  delivery: z.boolean().optional(),
  dineIn: z.boolean().optional(),
  goodForChildren: z.boolean().optional(),
  goodForGroups: z.boolean().optional(),
  goodForWatchingSports: z.boolean().optional(),
  liveMusic: z.boolean().optional(),
  menuForChildren: z.boolean().optional(),
  parkingOptions: z.object({
    freeParkingLot: z.boolean().optional(),
    freeStreetParking: z.boolean().optional(),
    paidParkingLot: z.boolean().optional(),
    paidStreetParking: z.boolean().optional(),
    valetParking: z.boolean().optional(),
  }).optional(),
  paymentOptions: z.object({
    acceptsCashOnly: z.boolean().optional(),
    acceptsCreditCards: z.boolean().optional(),
    acceptsDebitCards: z.boolean().optional(),
    acceptsNfc: z.boolean().optional(),
  }).optional(),
  outdoorSeating: z.boolean().optional(),
  reservable: z.boolean().optional(),
  restroom: z.boolean().optional(),
  servesBeer: z.boolean().optional(),
  servesBreakfast: z.boolean().optional(),
  servesBrunch: z.boolean().optional(),
  servesCocktails: z.boolean().optional(),
  servesCoffee: z.boolean().optional(),
  servesDessert: z.boolean().optional(),
  servesDinner: z.boolean().optional(),
  servesLunch: z.boolean().optional(),
  servesVegetarianFood: z.boolean().optional(),
  servesWine: z.boolean().optional(),
  takeout: z.boolean().optional(),
});

const responseSchema = z.object({ places: z.array(place).max(1).optional() });
type GooglePlace = z.infer<typeof place>;

const FIELD_MASK = [
  "places.id", "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber",
  "places.websiteUri", "places.googleMapsUri", "places.primaryTypeDisplayName", "places.priceLevel",
  "places.rating", "places.userRatingCount", "places.businessStatus", "places.currentOpeningHours", "places.regularOpeningHours",
  "places.photos", "places.reviews", "places.accessibilityOptions", "places.allowsDogs", "places.curbsidePickup",
  "places.delivery", "places.dineIn", "places.goodForChildren", "places.goodForGroups", "places.goodForWatchingSports",
  "places.liveMusic", "places.menuForChildren", "places.parkingOptions", "places.paymentOptions", "places.outdoorSeating", "places.reservable", "places.restroom",
  "places.servesBeer", "places.servesBreakfast", "places.servesBrunch", "places.servesCocktails",
  "places.servesCoffee", "places.servesDessert", "places.servesDinner", "places.servesLunch",
  "places.servesVegetarianFood", "places.servesWine", "places.takeout",
].join(",");

const serviceLabels: readonly [keyof GooglePlace, string][] = [
  ["dineIn", "Dine-in"], ["takeout", "Takeaway"], ["delivery", "Delivery"],
  ["curbsidePickup", "Kerbside pickup"], ["reservable", "Reservations"],
  ["outdoorSeating", "Outdoor seating"], ["allowsDogs", "Dogs allowed"],
  ["goodForChildren", "Good for children"], ["goodForGroups", "Good for groups"],
  ["goodForWatchingSports", "Good for watching sport"], ["liveMusic", "Live music"],
  ["menuForChildren", "Children’s menu"], ["restroom", "Toilets"], ["servesBreakfast", "Breakfast"],
  ["servesBrunch", "Brunch"], ["servesLunch", "Lunch"], ["servesDinner", "Dinner"],
  ["servesCoffee", "Coffee"], ["servesDessert", "Dessert"],
  ["servesVegetarianFood", "Vegetarian options"], ["servesBeer", "Beer"],
  ["servesWine", "Wine"], ["servesCocktails", "Cocktails"],
];

export function isGooglePlacesEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_GOOGLE_PLACES_ENABLED === "true";
}

function config(env: Readonly<Record<string, string | undefined>> = process.env): { apiKey: string; proxySecret: string } | null {
  if (!isGooglePlacesEnabled(env)) return null;
  const apiKey = env.GOOGLE_MAPS_PLACES_API_KEY?.trim();
  const proxySecret = env.GOOGLE_PLACES_PHOTO_PROXY_SECRET?.trim();
  return apiKey && proxySecret && proxySecret.length >= 32 ? { apiKey, proxySecret } : null;
}

function photoToken(name: string, expiresAt: number, secret: string): string {
  return createHmac("sha256", secret).update(`${name}\n${expiresAt}`).digest("base64url");
}

export function signedPhotoUrl(name: string, env: Readonly<Record<string, string | undefined>> = process.env, now = Date.now()): string | undefined {
  const settings = config(env);
  if (!settings || !PHOTO_NAME.test(name)) return undefined;
  const expiresAt = Math.floor(now / 1_000) + 15 * 60;
  const token = photoToken(name, expiresAt, settings.proxySecret);
  return `/api/rewards/google-place-photo?name=${encodeURIComponent(name)}&exp=${expiresAt}&token=${encodeURIComponent(token)}`;
}

export function verifyPhotoRequest(name: string, token: string, expiresAt: number, env: Readonly<Record<string, string | undefined>> = process.env, now = Date.now()): boolean {
  const settings = config(env);
  if (!settings || !PHOTO_NAME.test(name)) return false;
  const nowSeconds = Math.floor(now / 1_000);
  if (!Number.isSafeInteger(expiresAt) || expiresAt < nowSeconds || expiresAt > nowSeconds + 30 * 60) return false;
  const expected = Buffer.from(photoToken(name, expiresAt, settings.proxySecret));
  const supplied = Buffer.from(token);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

function accessibilityOptions(value: GooglePlace["accessibilityOptions"]): string[] {
  if (!value) return [];
  return [
    value.wheelchairAccessibleEntrance ? "Wheelchair-accessible entrance" : null,
    value.wheelchairAccessibleParking ? "Wheelchair-accessible parking" : null,
    value.wheelchairAccessibleRestroom ? "Wheelchair-accessible toilet" : null,
    value.wheelchairAccessibleSeating ? "Wheelchair-accessible seating" : null,
  ].filter((item): item is string => Boolean(item));
}

function nestedServiceOptions(value: GooglePlace): string[] {
  const parking = value.parkingOptions;
  const payment = value.paymentOptions;
  return [
    parking?.freeParkingLot ? "Free car park" : null,
    parking?.freeStreetParking ? "Free street parking" : null,
    parking?.paidParkingLot ? "Paid car park" : null,
    parking?.paidStreetParking ? "Paid street parking" : null,
    parking?.valetParking ? "Valet parking" : null,
    payment?.acceptsCashOnly ? "Cash only" : null,
    payment?.acceptsCreditCards ? "Credit cards" : null,
    payment?.acceptsDebitCards ? "Debit cards" : null,
    payment?.acceptsNfc ? "Contactless payments" : null,
  ].filter((item): item is string => Boolean(item));
}

function postcode(value: string): string | undefined {
  return value.toUpperCase().match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/)?.[0].replace(/\s+/g, "");
}

function toEnrichment(value: GooglePlace, env: Readonly<Record<string, string | undefined>>): GooglePlaceEnrichment {
  const photo = value.photos?.[0];
  const photos = (value.photos ?? []).slice(0, 6).flatMap((item) => {
    const url = signedPhotoUrl(item.name, env);
    return url ? [{ url, attributions: item.authorAttributions ?? [] }] : [];
  });
  return {
    placeId: value.id,
    displayName: value.displayName.text,
    formattedAddress: value.formattedAddress,
    phone: value.nationalPhoneNumber,
    websiteUri: value.websiteUri,
    googleMapsUri: value.googleMapsUri,
    primaryType: value.primaryTypeDisplayName?.text,
    priceLevel: value.priceLevel?.replace(/^PRICE_LEVEL_/, "").replaceAll("_", " ").toLowerCase(),
    rating: value.rating,
    userRatingCount: value.userRatingCount,
    openNow: value.currentOpeningHours?.openNow,
    weekdayDescriptions: value.regularOpeningHours?.weekdayDescriptions ?? [],
    serviceOptions: [...serviceLabels.filter(([key]) => value[key] === true).map(([, label]) => label), ...nestedServiceOptions(value)],
    accessibilityOptions: accessibilityOptions(value.accessibilityOptions),
    photoUrl: photo ? signedPhotoUrl(photo.name, env) : undefined,
    photoAttributions: photo?.authorAttributions ?? [],
    photos,
    reviews: (value.reviews ?? []).slice(0, 3).map((review) => ({
      authorName: review.authorAttribution.displayName,
      authorUri: review.authorAttribution.uri,
      rating: review.rating,
      relativeTime: review.relativePublishTimeDescription,
      text: review.text.text,
      googleMapsUri: review.googleMapsUri,
    })),
  };
}

export async function findGooglePlace(
  partner: Pick<RewardPartner, "name" | "area">,
  env: Readonly<Record<string, string | undefined>> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<GooglePlaceEnrichment | undefined> {
  const settings = config(env);
  if (!settings) return undefined;
  const response = await fetcher(`${PLACES_ORIGIN}${TEXT_SEARCH_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": settings.apiKey,
      "x-goog-fieldmask": FIELD_MASK,
    },
    body: JSON.stringify({
      textQuery: `${partner.name}, ${partner.area}`.slice(0, 500),
      languageCode: "en",
      regionCode: "GB",
      maxResultCount: 1,
      locationBias: { circle: { center: { latitude: 53.8008, longitude: -1.5491 }, radius: 25_000 } },
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) return undefined;
  const parsed = responseSchema.safeParse(await response.json());
  if (!parsed.success || !parsed.data.places?.[0]) return undefined;
  const expectedPostcode = postcode(partner.area);
  if (expectedPostcode && postcode(parsed.data.places[0].formattedAddress) !== expectedPostcode) return undefined;
  return toEnrichment(parsed.data.places[0], env);
}

export async function enrichPartnersWithGoogle<T extends RewardPartner>(
  partners: readonly T[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<T[]> {
  const branded = attachOfficialPartnerBrands(partners);
  if (!config(env)) return branded;
  const selected = branded.slice(0, MAX_PARTNERS_PER_PAGE);
  const enriched = await Promise.all(selected.map(async (partner) => {
    try {
      const google = await findGooglePlace(partner, env);
      return google ? { ...partner, google } : partner;
    } catch {
      return partner;
    }
  }));
  return [...enriched, ...branded.slice(MAX_PARTNERS_PER_PAGE)];
}

export async function resolveGooglePhoto(
  name: string,
  token: string,
  expiresAt: number,
  env: Readonly<Record<string, string | undefined>> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<string | undefined> {
  const settings = config(env);
  if (!settings || !verifyPhotoRequest(name, token, expiresAt, env)) return undefined;
  const endpoint = new URL(`${PLACES_ORIGIN}/v1/${name}/media`);
  endpoint.searchParams.set("maxWidthPx", "1200");
  endpoint.searchParams.set("skipHttpRedirect", "true");
  endpoint.searchParams.set("key", settings.apiKey);
  const response = await fetcher(endpoint, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(4_000) });
  if (!response.ok) return undefined;
  const body = z.object({ photoUri: z.string().url() }).safeParse(await response.json());
  if (!body.success) return undefined;
  const uri = new URL(body.data.photoUri);
  return uri.protocol === "https:" && (uri.hostname === "lh3.googleusercontent.com" || uri.hostname.endsWith(".googleusercontent.com"))
    ? uri.toString()
    : undefined;
}
