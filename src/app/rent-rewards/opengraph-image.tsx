import { SHOWCASE_OG_SIZE, showcaseOgImage } from "@/lib/rewards/partner-showcase-og";

export const runtime = "nodejs";
export const alt = "Accqui Leeds partner offers: open offers at local Leeds places. Mention Accqui when you pay.";
export const size = SHOWCASE_OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return showcaseOgImage();
}
