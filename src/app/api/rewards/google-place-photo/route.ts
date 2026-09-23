import { NextRequest, NextResponse } from "next/server";
import { resolveGooglePhoto } from "@/lib/rewards/google-places";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store, max-age=0", "referrer-policy": "no-referrer" };

export async function GET(request: NextRequest) {
  const name = request.nextUrl.searchParams.get("name") ?? "";
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const expiresAt = Number(request.nextUrl.searchParams.get("exp"));
  const photoUri = await resolveGooglePhoto(name, token, expiresAt).catch(() => undefined);
  if (!photoUri) return NextResponse.json({ error: "Photo unavailable" }, { status: 404, headers: noStore });
  return NextResponse.redirect(photoUri, { status: 307, headers: noStore });
}
