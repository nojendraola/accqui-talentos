// Synthetic public DTOs only. No production business, offer or identity data.
import type { PublicCataloguePartner, PublicCatalogueOffer, PublicCatalogueLocation } from "@/lib/rewards/public-catalogue";

export type FixtureLocation = PublicCatalogueLocation & {
  id?: string; address?: string; postcode?: string;
  openingHours?: { day: number; opens: string; closes: string }[];
};
export type FixtureOffer = PublicCatalogueOffer & {
  description?: string; terms?: string; validTo?: string; pointsCost?: number;
  discountPercent?: number; pointsBonus?: number; cashbackPence?: number; voucherValidityMinutes?: number;
};
export type FixturePartner = Omit<PublicCataloguePartner, "locations" | "offers"> & {
  sourceKey: string; description: string; tags: string[];
  locations: FixtureLocation[]; offers: FixtureOffer[];
};
const uuid = (prefix: number, index: number) => `${prefix}0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

export function syntheticPublicPartners(): FixturePartner[] {
  return Array.from({ length: 16 }, (_, index) => {
    const id = uuid(1, index), category = index % 2 ? "Coffee" : "Food";
    const offer: FixtureOffer = {
      id: uuid(2, index), partnerId: id, partnerName: `Fixture venue ${index + 1}`, category,
      tint: index % 2 ? "#243d35" : "#c9f3df", type: "discount", title: `Published offer ${index + 1}`,
      description: `Offer description ${index + 1} from the business.`,
      terms: `Exact terms ${index + 1}: mention Accqui before paying.\nTwo people maximum; excludes delivery.`,
      validTo: "2026-11-30", pointsCost: index % 2 ? 200 : 0, discountPercent: 15,
      pointsBonus: 25, cashbackPence: 125, voucherValidityMinutes: 15,
    };
    return {
      id, sourceKey: `fixture-source-${index + 1}`, name: offer.partnerName, category, tint: offer.tint,
      description: `Business-owned description ${index + 1}.`, tags: index ? ["Outdoor seating"] : ["Coeliac friendly"],
      locations: [{ id: uuid(3, index), name: `Venue ${index + 1} main location`, area: "LS1", primary: true,
        address: `${index + 1} Synthetic Street`, postcode: "LS1 1AA", openingHours: [
          { day: 1, opens: "12:00", closes: "14:00" }, { day: 1, opens: "17:00", closes: "22:00" },
          { day: 6, opens: "22:00", closes: "02:00" },
        ] }],
      offers: [offer],
      ...(index === 0 ? { officialBrand: { key: "fixture", sourceUrl: "https://fixture.invalid/", logoUrl: "/partner-logos/synthetic.svg" } } : {}),
    };
  });
}

export function fixtureCatalogueProps(partners = syntheticPublicPartners()) {
  return {
    catalogue: { partners, offers: partners.flatMap((partner) => partner.offers) },
    partnerHrefs: Object.fromEntries(partners.map((partner) => [partner.id, `/rent-rewards/partners/${partner.id}`])),
    offerHrefs: Object.fromEntries(partners.flatMap((partner) => partner.offers.map((offer) => [offer.id, `/auth/signin?next=${encodeURIComponent(`/app/offer/${offer.id}`)}`]))),
  };
}
