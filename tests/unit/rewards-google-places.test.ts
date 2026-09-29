import { describe, expect, it, vi } from "vitest";

import {
  findGooglePlace,
  isGooglePlacesEnabled,
  resolveGooglePhoto,
  signedPhotoUrl,
  verifyPhotoRequest,
} from "@/lib/rewards/google-places";

const env = {
  REWARDS_GOOGLE_PLACES_ENABLED: "true",
  GOOGLE_MAPS_PLACES_API_KEY: "server-only-test-key",
  GOOGLE_PLACES_PHOTO_PROXY_SECRET: "a-test-photo-proxy-secret-longer-than-32-characters",
};

const googlePlace = {
  id: "ChIJ-test-place",
  displayName: { text: "Crumbb" },
  formattedAddress: "154 Hyde Park Road, Leeds LS6 1AF, UK",
  nationalPhoneNumber: "07934 530004",
  websiteUri: "https://crumbb.co.uk/",
  googleMapsUri: "https://maps.google.com/?cid=1",
  primaryTypeDisplayName: { text: "Bakery" },
  priceLevel: "PRICE_LEVEL_MODERATE",
  rating: 4.8,
  userRatingCount: 131,
  currentOpeningHours: { openNow: true },
  regularOpeningHours: { weekdayDescriptions: ["Monday: Closed", "Tuesday: 10:00–22:00"] },
  dineIn: true,
  takeout: true,
  accessibilityOptions: { wheelchairAccessibleEntrance: true },
  photos: [{
    name: "places/ChIJ-test-place/photos/photo_1",
    authorAttributions: [{ displayName: "Crumbb", uri: "https://maps.google.com/maps/contrib/1" }],
  }],
  reviews: [{
    authorAttribution: { displayName: "Local Guide", uri: "https://maps.google.com/maps/contrib/2" },
    rating: 5,
    relativePublishTimeDescription: "a month ago",
    text: { text: "Excellent independent bakery." },
    googleMapsUri: "https://maps.google.com/review/2",
  }],
};

describe("Google Places rewards enrichment", () => {
  it("is default-off and requires the exact true value", () => {
    expect(isGooglePlacesEnabled({})).toBe(false);
    expect(isGooglePlacesEnabled({ REWARDS_GOOGLE_PLACES_ENABLED: "TRUE" })).toBe(false);
    expect(isGooglePlacesEnabled(env)).toBe(true);
  });

  it("does not call Google when disabled", async () => {
    const fetcher = vi.fn();
    await expect(findGooglePlace({ name: "Crumbb", area: "Leeds" }, {}, fetcher)).resolves.toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses a server-only key, one Leeds-biased result and preserves attribution", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ places: [googlePlace] }), { status: 200 }));
    const result = await findGooglePlace({ name: "Crumbb", area: "154 Hyde Park Rd, Leeds LS6 1AF" }, env, fetcher);
    expect(result).toMatchObject({
      displayName: "Crumbb",
      googleMapsUri: "https://maps.google.com/?cid=1",
      openNow: true,
      serviceOptions: ["Dine-in", "Takeaway"],
      accessibilityOptions: ["Wheelchair-accessible entrance"],
      photoAttributions: [{ displayName: "Crumbb" }],
      photos: [{ attributions: [{ displayName: "Crumbb" }] }],
      reviews: [{ authorName: "Local Guide", rating: 5, text: "Excellent independent bakery." }],
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(init.headers["x-goog-api-key"]).toBe(env.GOOGLE_MAPS_PLACES_API_KEY);
    expect(init.body).not.toContain(env.GOOGLE_MAPS_PLACES_API_KEY);
    expect(JSON.parse(init.body)).toMatchObject({ maxResultCount: 1, regionCode: "GB" });
    expect(result?.photoUrl).toMatch(/^\/api\/rewards\/google-place-photo\?/);
  });

  it("rejects malformed Google responses instead of leaking partial data", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ places: [{ id: "partial" }] }), { status: 200 }));
    await expect(findGooglePlace({ name: "Business", area: "Leeds" }, env, fetcher)).resolves.toBeUndefined();
  });

  it("rejects a Google result whose postcode does not match the verified Accqui address", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ places: [{ ...googlePlace, formattedAddress: "Somewhere, London SW1A 1AA, UK" }] }), { status: 200 }));
    await expect(findGooglePlace({ name: "Crumbb", area: "154 Hyde Park Rd, Leeds LS6 1AF" }, env, fetcher)).resolves.toBeUndefined();
  });

  it("signs only valid photo resource names and refuses tampering", () => {
    const name = "places/ChIJ-test-place/photos/photo_1";
    const now = Date.UTC(2026, 8, 23);
    const url = new URL(signedPhotoUrl(name, env, now)!, "https://accqui.test");
    const expiresAt = Number(url.searchParams.get("exp"));
    expect(verifyPhotoRequest(name, url.searchParams.get("token")!, expiresAt, env, now)).toBe(true);
    expect(verifyPhotoRequest(`${name}x`, url.searchParams.get("token")!, expiresAt, env, now)).toBe(false);
    expect(verifyPhotoRequest(name, url.searchParams.get("token")!, expiresAt, env, now + 16 * 60 * 1_000)).toBe(false);
    expect(signedPhotoUrl("https://attacker.example/photo", env)).toBeUndefined();
  });

  it("accepts only Google-hosted HTTPS photo redirects", async () => {
    const name = "places/ChIJ-test-place/photos/photo_1";
    const url = new URL(signedPhotoUrl(name, env)!, "https://accqui.test");
    const token = url.searchParams.get("token")!;
    const expiresAt = Number(url.searchParams.get("exp"));
    const googleFetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ photoUri: "https://lh3.googleusercontent.com/photo" }), { status: 200 }));
    await expect(resolveGooglePhoto(name, token, expiresAt, env, googleFetcher)).resolves.toBe("https://lh3.googleusercontent.com/photo");
    const hostileFetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ photoUri: "https://attacker.example/photo" }), { status: 200 }));
    await expect(resolveGooglePhoto(name, token, expiresAt, env, hostileFetcher)).resolves.toBeUndefined();
  });
});
