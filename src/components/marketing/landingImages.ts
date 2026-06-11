// Placeholder imagery for the design explorations. Self-contained local SVGs
// live in /public/placeholders/ — zero external requests, works offline.
// Swap for Accqui's own photography before launch. Use with a plain <img> or
// CSS background-image (NOT next/image — avoids remote-domain config for mocks).

/**
 * Returns a local placeholder path for any arbitrary seed/size.
 * Falls back to the generic hero placeholder rather than hitting picsum.
 * The `opts` parameter is kept for API compatibility but has no effect on
 * local SVGs (which are inherently vector / scalable).
 */
export function img(
  _seed: string,
  _w: number,
  _h: number,
  _opts?: { grayscale?: boolean; blur?: number },
): string {
  return "/placeholders/hero.svg";
}

export const IMG = {
  // Hero / large feature imagery
  hero: "/placeholders/hero.svg",
  heroPortrait: "/placeholders/hero-portrait.svg",
  heroWide: "/placeholders/hero-wide.svg",
  // Product / app mockup slot (place inside a CSS device frame)
  appMockup: "/placeholders/app-mockup.svg",
  appWide: "/placeholders/app-wide.svg",
  // Lifestyle / housing
  interiorWide: "/placeholders/interior-wide.svg",
  interior2: "/placeholders/interior2.svg",
  keys: "/placeholders/keys.svg",
  moveIn: "/placeholders/move-in.svg",
  document: "/placeholders/document.svg",
  doorway: "/placeholders/doorway.svg",
  cityscape: "/placeholders/cityscape.svg",
  // People
  founder: "/placeholders/founder.svg",
  // Section sets
  featureThumbs: Array.from({ length: 6 }, (_, i) => `/placeholders/feature-${i + 1}.svg`),
  // Testimony avatars removed (Sprint 5): the discs invented personhood the
  // provenance note had to disclaim. The avatar-*.svg files stay on disk,
  // unreferenced, in case real, permissioned portraits replace them later.
  // Cohesive monochrome variants (for premium / editorial looks)
  heroMono: "/placeholders/hero-mono.svg",
  interiorMono: "/placeholders/interior-mono.svg",
};

// Neutral placeholder "trusted by / as featured in" marks — NOT real outlets,
// so no false press claims. Designs render these as simple wordmarks.
export const PLACEHOLDER_LOGOS = ["Nimbus", "Foundry", "Northwind", "Lattice", "Kindred", "Atlas"];
