/** Discovery never changes offer eligibility or requests browser location on load. */
export function isLocationRadiusDiscoveryEnabled(env: Readonly<Record<string,string|undefined>> = process.env): boolean {
  return env.REWARDS_LOCATION_RADIUS_DISCOVERY_ENABLED === "true"
    && env.ACCQUI_BROWSER_IDENTITY_MODE === "identity-platform";
}
