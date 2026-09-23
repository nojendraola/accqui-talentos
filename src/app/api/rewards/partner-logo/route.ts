import { NextRequest, NextResponse } from "next/server";
import { officialPartnerLogoAsset } from "@/lib/rewards/official-partner-brands";

const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/svg+xml", "image/webp"]);
const MAX_LOGO_BYTES = 1_000_000;

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const assetUrl = officialPartnerLogoAsset(request.nextUrl.searchParams.get("brand") ?? "");
  if (!assetUrl) return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  try {
    const response = await fetch(assetUrl, { cache: "no-store", signal: AbortSignal.timeout(4_000), redirect: "follow" });
    const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    const declaredSize = Number(response.headers.get("content-length") ?? 0);
    if (!response.ok || !type || !ALLOWED_TYPES.has(type) || declaredSize > MAX_LOGO_BYTES) {
      return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
    }
    const bytes = await response.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_LOGO_BYTES) {
      return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
    }
    return new NextResponse(bytes, {
      headers: {
        "content-type": type,
        // Netlify's default cache key does not include arbitrary query values.
        // Keeping this response uncacheable prevents one partner's logo being
        // served for a different `brand` key at the edge.
        "cache-control": "no-store",
        "content-security-policy": "sandbox",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  }
}
