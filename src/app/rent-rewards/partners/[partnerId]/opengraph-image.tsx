import { findShowcasePartner } from "@/lib/rewards/partner-showcase";
import { SHOWCASE_OG_SIZE, partnerOgImage, showcaseOgImage } from "@/lib/rewards/partner-showcase-og";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "An Accqui Leeds partner offer and its published conditions.";
export const size = SHOWCASE_OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ partnerId: string }> }) {
  const partner = findShowcasePartner((await params).partnerId);
  return partner ? partnerOgImage(partner) : showcaseOgImage();
}
