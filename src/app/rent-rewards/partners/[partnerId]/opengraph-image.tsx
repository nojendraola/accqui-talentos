import { getPublicPartner } from "@/lib/rewards/public-catalogue";
import { SHOWCASE_OG_SIZE, partnerOgImage, unavailablePartnerOgImage } from "@/lib/rewards/partner-showcase-og";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "An Accqui partner and its published offers and conditions.";
export const size = SHOWCASE_OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ partnerId: string }> }) {
  const result = await getPublicPartner((await params).partnerId);
  return result.state === "ready" ? partnerOgImage(result.partner) : unavailablePartnerOgImage(result.state);
}
