import { SHOWCASE_OG_SIZE, showcaseOgImage } from "@/lib/rewards/partner-showcase-og";

export const runtime = "nodejs";
export const alt = "Accqui Leeds partner offers. Sign in and verify rent before redeeming; standard offers cost zero points.";
export const size = SHOWCASE_OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return showcaseOgImage();
}
