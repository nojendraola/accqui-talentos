// Ideal Postcodes implementation of AddressProvider.
//
// This is the ONLY module that knows Ideal Postcodes' field names. It reads the
// fields the previous inline route deliberately discarded — latitude, longitude,
// udprn/uprn, country — because the property anchor and the England jurisdiction
// check both depend on them.
//
// Server-only: reads IDEAL_POSTCODES_API_KEY. Never import from a "use client"
// module. The key is never echoed in any branch, including error paths.
//
// FIELD-NAME CAUTION: the field mapping below is defensive on purpose. Every
// field is read optionally and every absence has a defined, fail-closed
// meaning — an absent `country` yields JURISDICTION_UNRESOLVED rather than a
// guess, and an absent coordinate yields quality NONE rather than a
// fabricated one. If the live plan returns a different shape, the failure is a
// refusal to create a property, not a silently wrong anchor.

import type {
  AddressLookupOutcome,
  AddressProvider,
  CoordinateQuality,
  ResolvedAddress,
} from "./types";
import { UK_POSTCODE_RE, normalisePostcode } from "./types";

const PROVIDER_NAME = "ideal_postcodes";
const TIMEOUT_MS = 8000;

/** The subset of the provider payload we consume. All optional by design. */
interface IdealPostcodesAddress {
  line_1?: string | null;
  line_2?: string | null;
  post_town?: string | null;
  postcode?: string | null;
  country?: string | null;
  udprn?: number | string | null;
  uprn?: number | string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  dataset?: string | null;
}

interface IdealPostcodesResponse {
  code?: number;
  result?: IdealPostcodesAddress[];
}

function text(v: unknown): string | null {
  if (typeof v === "string") {
    const t = v.trim();
    return t === "" ? null : t;
  }
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** Coordinates arrive as number or numeric string depending on plan/serialiser. */
function coord(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  // 0,0 is in the Gulf of Guinea — a classic "missing coordinate" sentinel.
  return n;
}

/**
 * Classify the fix. We only ever DOWNGRADE confidence on missing information;
 * we never invent a coordinate.
 *
 * DELIBERATELY CONSERVATIVE: any usable pair is classified APPROXIMATE, never
 * ROOFTOP. Ideal Postcodes' address-level datasets are documented to carry
 * per-address coordinates, but we have not verified the dataset field's values
 * against a live response, and inferring "rooftop" from a regex over a string we
 * have never seen would be unearned confidence — the kind that later justifies a
 * tighter geofence radius than the data supports. Upgrading to "rooftop"
 * requires confirming the provider's dataset semantics first, at which point
 * this function is the single place to change.
 *
 * Returns NONE when there is no usable coordinate, including the 0,0 sentinel
 * (the Gulf of Guinea — a classic "missing coordinate" placeholder).
 */
function classifyCoordinate(
  lat: number | null,
  lng: number | null,
): CoordinateQuality {
  if (lat === null || lng === null) return "NONE";
  if (lat === 0 && lng === 0) return "NONE";
  return "APPROXIMATE";
}

function normaliseAddress(
  line1: string,
  line2: string | null,
  town: string | null,
  postcode: string,
): string {
  return [line1, line2, town, postcode].filter(Boolean).join(", ");
}

function mapAddress(
  a: IdealPostcodesAddress,
  fallbackPostcode: string,
): ResolvedAddress | null {
  const line1 = text(a.line_1);
  // Without a first line we have no usable address identity.
  if (!line1) return null;

  const postcode = text(a.postcode) ?? fallbackPostcode;
  const line2 = text(a.line_2);
  const postTown = text(a.post_town);
  const dataset = text(a.dataset);

  const rawLat = coord(a.latitude, -90, 90);
  const rawLng = coord(a.longitude, -180, 180);
  const quality = classifyCoordinate(rawLat, rawLng);

  // Quality and coordinates must agree, or the anchor_quality_coherent CHECK in
  // migration 0027 rejects the row: it asserts (quality = 'NONE') = (latitude
  // is null). A 0,0 sentinel classifies as NONE while still being a numeric
  // pair, so the coordinates are dropped here rather than written as a position
  // we do not believe. A half pair is likewise treated as absent.
  const usable = quality !== "NONE";
  const latitude = usable ? rawLat : null;
  const longitude = usable ? rawLng : null;

  // udprn is the stable per-address key; fall back to uprn, then to a derived
  // key so the browser always has something to send back.
  const providerAddressId =
    text(a.udprn) ?? text(a.uprn) ?? `${postcode}|${line1}`.slice(0, 64);

  return {
    providerAddressId,
    provider: PROVIDER_NAME,
    line1,
    line2,
    postTown,
    postcode,
    normalizedAddress: normaliseAddress(line1, line2, postTown, postcode),
    countryCode: "GB",
    providerCountry: text(a.country),
    uprn: text(a.uprn),
    latitude,
    longitude,
    coordinateQuality: quality,
    coordinateSource: usable ? (dataset ?? PROVIDER_NAME) : null,
  };
}

export const idealPostcodesProvider: AddressProvider = {
  name: PROVIDER_NAME,

  isConfigured(): boolean {
    return Boolean(process.env.IDEAL_POSTCODES_API_KEY);
  },

  async lookupByPostcode(
    rawPostcode: string,
    signal?: AbortSignal,
  ): Promise<AddressLookupOutcome> {
    const postcode = normalisePostcode(rawPostcode);
    if (!postcode || !UK_POSTCODE_RE.test(postcode)) {
      return { kind: "not_found" };
    }

    const apiKey = process.env.IDEAL_POSTCODES_API_KEY;
    if (!apiKey) return { kind: "not_configured" };

    const url =
      `https://api.ideal-postcodes.co.uk/v1/postcodes/${encodeURIComponent(postcode)}` +
      `?api_key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort);

    let data: IdealPostcodesResponse;
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      // Parse regardless of res.ok — a not-found postcode is HTTP 404 with a
      // JSON body carrying code 4040.
      data = (await res.json()) as IdealPostcodesResponse;
    } catch {
      // Network failure, timeout, or non-JSON body. Never leak the key.
      return { kind: "provider_error", reason: "unreachable" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    if (data?.code === 4040) return { kind: "not_found" };

    if (data?.code !== 2000 || !Array.isArray(data.result)) {
      // Carry the provider's own code into the reason. "unexpected_response"
      // was true but useless: a depleted key (4020), a disabled key (4021) and
      // a genuinely malformed body all looked identical in the logs, so the one
      // failure an operator can actually FIX was indistinguishable from the
      // ones they cannot. The code is a status, not a secret — the key never
      // appears here or anywhere else.
      return {
        kind: "provider_error",
        reason: `unexpected_response:${data?.code ?? "no_code"}`,
      };
    }

    const addresses = data.result
      .map((a) => mapAddress(a, postcode))
      .filter((a): a is ResolvedAddress => a !== null);

    if (addresses.length === 0) return { kind: "not_found" };
    return { kind: "ok", addresses };
  },
};

/**
 * Provider selection. One provider today; the indirection exists so swapping
 * it is a change in this file rather than across the property domain.
 */
export function getAddressProvider(): AddressProvider {
  return idealPostcodesProvider;
}
