// Stable, server-derived keys from the existing Leeds catalogue import.
// This is an asset/legacy-link registry, never a second business/offer catalogue.
export const CATALOGUE_SOURCE_KEYS = [
  "uyare", "tharavadu", "the-med", "punjabi-heaven", "crumbb",
  "m-plus-matcha", "suraj", "indian-kirana", "hyde-park-cafe", "kesar",
  "haute-dolci", "yed-care", "habibi", "dastaan", "akshar-supermarket",
  "indian-tiffin-room",
] as const;

export function catalogueSourceKey(value: unknown): string | undefined {
  return typeof value === "string" && CATALOGUE_SOURCE_KEYS.some((key) => key === value)
    ? value : undefined;
}
