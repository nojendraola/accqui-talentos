import type { OfficialPartnerBrand, RewardPartner } from "./catalogue";
import { LEEDS_PARTNER_SHOWCASE, partnerPath } from "./partner-showcase";
import { partnerLogo, partnerLogoSource } from "./partner-logos";
import { catalogueSourceKey } from "./catalogue-source-key";

export type ApprovedPartnerIdentity = Readonly<{ partnerId: string; sourceId: string }>;

// No approved production UUID-to-source register exists in the checked-in
// launch intake. Populate only from reviewed identity evidence, never names.
export const APPROVED_PARTNER_IDENTITIES: readonly ApprovedPartnerIdentity[] = Object.freeze([]);

export function partnerIdentityMap(
  identities: readonly ApprovedPartnerIdentity[] = APPROVED_PARTNER_IDENTITIES,
): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  const sources = new Set<string>();
  for (const { partnerId, sourceId } of identities) {
    const id = partnerId.toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
        !LEEDS_PARTNER_SHOWCASE.some((partner) => partner.id === sourceId) ||
        result.has(id) || sources.has(sourceId)) {
      throw new Error("Invalid or ambiguous approved partner identity mapping");
    }
    result.set(id, sourceId);
    sources.add(sourceId);
  }
  return result;
}

export function officialPartnerBrandForSource(sourceId: string): OfficialPartnerBrand | undefined {
  const source = LEEDS_PARTNER_SHOWCASE.find((partner) => partner.id === sourceId);
  if (!source) return undefined;
  return {
    key: source.id,
    ...(source.logo ? { logoUrl: source.logo.src } : {}),
    sourceUrl: source.link?.href ?? partnerLogoSource(source.id) ?? partnerPath(source),
  };
}

/** Artwork follows a server-derived stable key, never a mutable display name. */
export function cataloguePartnerBrand(value: unknown): OfficialPartnerBrand | undefined {
  const key = catalogueSourceKey(value);
  if (!key) return undefined;
  const logo = partnerLogo(key);
  const sourceUrl = partnerLogoSource(key);
  return sourceUrl ? { key, ...(logo ? { logoUrl: logo.src } : {}), sourceUrl } : undefined;
}

type BrandDefinition = OfficialPartnerBrand & { names: readonly string[]; assetUrl?: string };

const DEFINITIONS: readonly BrandDefinition[] = [
  { key: "uyare", names: ["uyare"], assetUrl: "https://uyare.co.uk/wp-content/uploads/2026/06/uyare-logo.png", sourceUrl: "https://uyare.co.uk/" },
  { key: "tharavadu", names: ["tharavadu"], assetUrl: "https://www.tharavadurestaurants.com/images/logo.png", sourceUrl: "https://www.tharavadurestaurants.com/" },
  { key: "the-med", names: ["the med greek street food", "the med"], assetUrl: "https://medgreekfood.uk/images/meedgreekfood-1.jpeg", sourceUrl: "https://medgreekfood.uk/" },
  { key: "punjabi-heaven", names: ["punjabi heaven"], assetUrl: "https://punjabiheaven.co.uk/wp-content/uploads/2021/06/ph-logo.png", sourceUrl: "https://punjabiheaven.co.uk/" },
  { key: "crumbb", names: ["crumbb", "crumbb bakehouse"], assetUrl: "https://www.crumbb.co.uk/cdn/shop/files/Main_Logo.png?v=1757155036&width=500", sourceUrl: "https://www.crumbb.co.uk/" },
  { key: "m-plus-matcha", names: ["m plus matcha", "mplusmatcha", "m+plusmatcha"], assetUrl: "https://mplusmatcha.com/icon.svg", sourceUrl: "https://mplusmatcha.com/story" },
  // The owned website currently returns a Cloudflare origin error. Until the
  // partner supplies an approved asset, the UI renders the official business
  // name as a wordmark instead of borrowing an unverified third-party image.
  { key: "indian-kirana", names: ["indian kirana", "indian kirana store"], sourceUrl: "https://indiankirana.co.uk/" },
  { key: "suraj", names: ["suraj", "sooraj store", "suraj store"], assetUrl: "https://www.surajstore.co.uk/logo.png", sourceUrl: "https://www.surajstore.co.uk/" },
];

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
}

/** Reviewed source-name asset lookup only; never an API identity join. */
export function officialPartnerBrand(name: string): OfficialPartnerBrand | undefined {
  const needle = normalise(name);
  const definition = DEFINITIONS.find((item) => item.names.some((candidate) => needle === normalise(candidate)));
  if (!definition) return undefined;
  return {
    key: definition.key,
    ...(definition.assetUrl ? { logoUrl: `/api/rewards/partner-logo?brand=${encodeURIComponent(definition.key)}` } : {}),
    sourceUrl: definition.sourceUrl,
  };
}

export function attachOfficialPartnerBrands<T extends RewardPartner>(
  partners: readonly T[],
  identities: readonly ApprovedPartnerIdentity[] = APPROVED_PARTNER_IDENTITIES,
): T[] {
  const mapping = partnerIdentityMap(identities);
  return partners.map((partner) => {
    const sourceId = mapping.get(partner.slug.toLowerCase());
    const officialBrand = cataloguePartnerBrand(partner.sourceKey)
      ?? (sourceId ? officialPartnerBrandForSource(sourceId) : undefined);
    return officialBrand ? { ...partner, officialBrand } : partner;
  });
}

export function officialPartnerLogoAsset(key: string): string | undefined {
  return DEFINITIONS.find((item) => item.key === key)?.assetUrl;
}
