// Geographic distance. Pure, dependency-free, unit tested.
//
// No mapping API: the great-circle distance between two nearby points is
// arithmetic, and calling a third party for it would add a network dependency,
// a key, a rate limit and a privacy leak (we would be handing a renter's live
// position to a vendor) in exchange for nothing.
//
// PostGIS is not installed on this project, so the calculation lives here rather
// than in SQL. The server is still authoritative — this module is what the
// server runs.

/** WGS-84 mean earth radius, metres. */
const EARTH_RADIUS_M = 6_371_008.8;

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Is this a usable coordinate? Rejects NaN, Infinity and out-of-range values. */
export function isValidLatitude(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;
}

export function isValidLongitude(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;
}

export function isValidCoordinate(v: unknown): v is LatLng {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return isValidLatitude(c.latitude) && isValidLongitude(c.longitude);
}

const toRadians = (deg: number): number => (deg * Math.PI) / 180;

/**
 * Great-circle distance in metres (haversine).
 *
 * Returns null rather than NaN for invalid input, so a bad coordinate can never
 * silently become a "distance" that compares favourably against a radius.
 * Haversine is well-conditioned at the small distances this gate cares about
 * (tens to hundreds of metres); the spherical-earth approximation contributes
 * well under a metre of error at that scale, which is irrelevant next to a GPS
 * accuracy measured in tens of metres.
 */
export function calculateDistanceMetres(
  a: LatLng,
  b: LatLng,
): number | null {
  if (!isValidCoordinate(a) || !isValidCoordinate(b)) return null;

  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  // clamp guards against a float epsilon pushing h just past 1
  const c = 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  return EARTH_RADIUS_M * c;
}
