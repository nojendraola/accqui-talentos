/** Venue coordinates are catalogue data; device coordinates stay in component memory. */
export type DiscoveryCoordinates = Readonly<{ latitude: number; longitude: number }>;
export type DiscoveryVenueLocations = {
  locations?: readonly DiscoveryCoordinates[];
};

export function validDiscoveryCoordinates(value: unknown): value is DiscoveryCoordinates {
  if (!value || typeof value !== "object") return false;
  const { latitude, longitude } = value as Partial<DiscoveryCoordinates>;
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

/** Main's view model can project live catalogue locations without coercion or extra fields. */
export function discoveryVenueCoordinates(locations: readonly unknown[]): DiscoveryCoordinates[] {
  return locations.filter(validDiscoveryCoordinates).map(({ latitude, longitude }) => ({ latitude, longitude }));
}

/** Approximate straight-line kilometres, never walking time or route distance. */
export function discoveryDistanceKm(origin: DiscoveryCoordinates, venue: DiscoveryCoordinates): number | null {
  if (!validDiscoveryCoordinates(origin) || !validDiscoveryCoordinates(venue)) return null;
  const radians = Math.PI / 180;
  const a = Math.sin((venue.latitude - origin.latitude) * radians / 2) ** 2 +
    Math.cos(origin.latitude * radians) * Math.cos(venue.latitude * radians) *
    Math.sin((venue.longitude - origin.longitude) * radians / 2) ** 2;
  return 6_371 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export function nearestDiscoveryDistanceKm(origin: DiscoveryCoordinates, partner: DiscoveryVenueLocations): number | null {
  let nearest: number | null = null;
  for (const venue of partner.locations ?? []) {
    const distance = discoveryDistanceKm(origin, venue);
    if (distance !== null && (nearest === null || distance < nearest)) nearest = distance;
  }
  return nearest;
}

/** Apply after search/category/saved filtering; preserve catalogue order and input objects. */
export function applyDiscoveryRadius<T extends DiscoveryVenueLocations>(
  partners: readonly T[],
  origin: DiscoveryCoordinates | null,
  radiusKm: number | null = null,
  nearestFirst = false,
): { items: { partner: T; distanceKm: number | null }[]; unavailableCount: number } {
  const hasOrigin = validDiscoveryCoordinates(origin);
  const items = partners.map((partner) => ({
    partner,
    distanceKm: hasOrigin ? nearestDiscoveryDistanceKm(origin, partner) : null,
  }));
  const unavailableCount = items.filter((item) => item.distanceKm === null).length;
  // Invalid radius inputs fail closed; a missing device fix leaves normal discovery intact.
  const filtered = !hasOrigin || radiusKm === null ? items : items.filter((item) =>
    Number.isFinite(radiusKm) && radiusKm > 0 && item.distanceKm !== null && item.distanceKm <= radiusKm,
  );
  if (hasOrigin && nearestFirst) {
    filtered.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }
  return { items: filtered, unavailableCount };
}

export function discoveryDistanceLabel(distanceKm: number | null): string {
  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm < 0) return "Distance unavailable";
  return distanceKm < 0.1 ? "Less than 0.1 km away · straight line" : `About ${distanceKm.toFixed(1)} km away · straight line`;
}

export function discoveryLocationError(code: number): string {
  if (code === 1) return "Location permission was denied. You can allow it in your browser settings and try again, or keep browsing all distances.";
  if (code === 3) return "Finding your location took too long. Try again, or keep browsing all distances.";
  return "Your location is unavailable. Try again, or keep browsing all distances.";
}
