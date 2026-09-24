/* eslint-disable @next/next/no-img-element -- Official logos are served by Accqui's fixed allowlisted proxy. */

import type { PublicCataloguePartner } from "@/lib/rewards/public-catalogue";

export function PublicPartnerLogo({ partner, large = false }: { partner: PublicCataloguePartner; large?: boolean }) {
  return (
    <div className={large ? "public-catalogue-logo public-catalogue-logo--large" : "public-catalogue-logo"}>
      {partner.officialBrand?.logoUrl ? (
        <img src={partner.officialBrand.logoUrl} alt={`${partner.name} official logo`} />
      ) : (
        <span aria-label={`${partner.name} wordmark`}>{partner.name}</span>
      )}
    </div>
  );
}
