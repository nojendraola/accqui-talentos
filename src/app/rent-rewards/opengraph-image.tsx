import { SHOWCASE_OG_SIZE, showcaseOgImage } from "@/lib/rewards/partner-showcase-og";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "Accqui Leeds partner offers and published conditions.";
export const size = SHOWCASE_OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return showcaseOgImage();
}
