import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
// Serve development event artwork. DEVELOPMENT PREVIEW ONLY.
//
// The stand-in for what Cloud Storage will do. It exists because the bytes have
// to come from somewhere for the customer listing to show them; it is not a
// storage design and must not be reported as one. See
// `src/lib/events/administration/artwork.ts`.
//
// Fails closed twice over: `artworkStoreDir()` returns null unless the Events
// preview guard passes AND EVENTS_DEV_ARTWORK_DIR is set, and `readArtwork`
// refuses any name the server itself could not have produced. Unknown object
// and refused name are the same 404, so this is not a probe for what exists.
//
// Deliberately NOT authenticated: an event's artwork is published alongside the
// event and is public information, exactly like the listing that shows it.
// Nothing private is reachable here — the names are content digests under an
// event id, and no other prefix can be requested.

import { NextResponse } from "next/server";
import {
  artworkAdapter,
  artworkSignedUrl,
  readArtwork,
} from "@/lib/events/administration/artwork";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ object: string[] }> },
) {
  if (!isEventsSurfaceEnabled()) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const { object } = await params;
  const objectName = object.join("/");

  // With Cloud Storage the bytes are not ours to serve. The route stays as the
  // page's only artwork URL — so the listing and detail markup do not change
  // between adapters, and no signed URL is ever written into a page or a row —
  // and redirects to a short-lived, generation-pinned URL minted per request.
  if (artworkAdapter() === "gcs") {
    const url = await artworkSignedUrl(objectName);
    if (!url) return new NextResponse("Not found", { status: 404 });
    return NextResponse.redirect(url, {
      status: 302,
      headers: {
        // Never cached by a shared cache: the URL it points at expires, and a
        // redirect held past that is a broken picture for everybody.
        "cache-control": "private, no-store",
      },
    });
  }

  const artwork = await readArtwork(objectName);
  if (!artwork) return new NextResponse("Not found", { status: 404 });

  return new NextResponse(new Uint8Array(artwork.bytes), {
    status: 200,
    headers: {
      "content-type": artwork.type,
      "content-length": String(artwork.bytes.length),
      // Content-addressed: the bytes at a given name never change, so this is
      // safe. It is also the only caching claim this module makes.
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
