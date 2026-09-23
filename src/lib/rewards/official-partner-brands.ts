import type { OfficialPartnerBrand, RewardPartner } from "./catalogue";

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

export function attachOfficialPartnerBrands(partners: readonly RewardPartner[]): RewardPartner[] {
  return partners.map((partner) => {
    const officialBrand = officialPartnerBrand(partner.name);
    return officialBrand ? { ...partner, officialBrand } : partner;
  });
}

export function officialPartnerLogoAsset(key: string): string | undefined {
  return DEFINITIONS.find((item) => item.key === key)?.assetUrl;
}
