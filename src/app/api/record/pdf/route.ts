// GET /api/record/pdf — export the signed-in tenant's OWN Move-In Record
// as a PDF. One record per user in v1, so no id parameter: the session
// alone decides whose record is exported.
//
// Privacy posture: move_in_* tables are owner-only with no admin SELECT.
// This route uses the service role purely to read THE CALLER'S OWN rows
// (every query carries an explicit user_id / record_id check) and to stamp
// last_exported_at. The record is otherwise read-only here — the PDF is an
// output, never a dependency.
//
// Failure discipline: the whole document is built in memory before a single
// byte is sent, so a failed generation is always a JSON 500 — never a
// partial or corrupt PDF body.

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import {
  generateMoveInPdf,
  type MoveInPdfPhoto,
  type MoveInPdfRoom,
} from "@/lib/pdf/moveInPdf";

export const runtime = "nodejs";

// Exports cap out at 60 photos (earliest receipt first). The cap is never
// silent: the generator stamps a notice page whenever it applies.
const PHOTO_CAP = 60;

const BUCKET = "move-in-photos";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function GET(): Promise<Response> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Not authenticated." }, 401);

  const admin = supabaseAdmin();

  // The caller's own record — explicit user_id check because the service
  // role bypasses RLS. Earliest record wins if data ever holds more than one.
  const { data: record, error: recordError } = await admin
    .from("move_in_records")
    .select("id, user_id, address_line, city, postcode, move_in_date, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (recordError) {
    console.error("[record/pdf] record load failed:", recordError);
    return json(
      { error: "We couldn't load your record just now. Nothing has changed — please try again." },
      500,
    );
  }
  if (!record) {
    return json(
      { error: "You don't have a move-in record yet, so there's nothing to export." },
      404,
    );
  }

  // Receipt-time order (created_at ascending) so the 60-photo cap keeps the
  // FIRST photos to reach us — and says so on the notice page.
  const { data: photos, error: photosError } = await admin
    .from("move_in_photos")
    .select("id, room_id, storage_path, mime, exif_taken_at, created_at")
    .eq("record_id", record.id)
    .order("created_at", { ascending: true });
  if (photosError) {
    console.error("[record/pdf] photos load failed:", photosError);
    return json(
      { error: "We couldn't load your photos just now. Nothing has changed — please try again." },
      500,
    );
  }

  // Rooms are read AFTER photos on purpose: a photo's room must exist when
  // the photo is inserted (FK), so any photo left without a matching room
  // here means the room — and, by cascade, the photo — was deleted between
  // the two reads. Dropping those photos matches what the record now holds;
  // the reverse order could silently drop photos of brand-new rooms.
  const { data: rooms, error: roomsError } = await admin
    .from("move_in_rooms")
    .select("id, name, notes, position, created_at")
    .eq("record_id", record.id)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (roomsError) {
    console.error("[record/pdf] rooms load failed:", roomsError);
    return json(
      { error: "We couldn't load your rooms just now. Nothing has changed — please try again." },
      500,
    );
  }

  const allPhotos = photos ?? [];
  const included = allPhotos.slice(0, PHOTO_CAP);
  const omittedPhotoCount = allPhotos.length - included.length;

  const photosByRoom = new Map<string, MoveInPdfPhoto[]>();
  for (const photo of included) {
    const list = photosByRoom.get(photo.room_id) ?? [];
    list.push({
      storagePath: photo.storage_path,
      mime: photo.mime,
      receivedAt: photo.created_at,
      exifTakenAt: photo.exif_taken_at,
    });
    photosByRoom.set(photo.room_id, list);
  }

  const pdfRooms: MoveInPdfRoom[] = (rooms ?? []).map((room) => ({
    name: room.name,
    notes: room.notes,
    photos: photosByRoom.get(room.id) ?? [],
  }));

  // Defence in depth: rows are already scoped to the caller's record, and
  // every storage path written by the app lives under the owner's folder.
  // Refuse to fetch anything that doesn't — it would mean a tampered row.
  const ownFolder = `${user.id}/`;
  const fetchPhotoBytes = async (storagePath: string): Promise<Uint8Array | null> => {
    if (!storagePath.startsWith(ownFolder)) {
      console.error("[record/pdf] storage path outside owner folder, refusing:", storagePath);
      return null;
    }
    const { data, error } = await admin.storage.from(BUCKET).download(storagePath);
    if (error || !data) {
      console.error("[record/pdf] photo download failed:", storagePath, error);
      return null;
    }
    return new Uint8Array(await data.arrayBuffer());
  };

  const exportedAt = new Date();

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await generateMoveInPdf(
      {
        recordId: record.id,
        addressLine: record.address_line,
        city: record.city,
        postcode: record.postcode,
        moveInDate: record.move_in_date,
        createdAt: record.created_at,
        exportedAt,
        rooms: pdfRooms,
        omittedPhotoCount,
      },
      fetchPhotoBytes,
    );
  } catch (err) {
    console.error("[record/pdf] generation failed:", err);
    return json(
      {
        error:
          "We couldn't generate your PDF this time. Your record is unchanged — please try again.",
      },
      500,
    );
  }

  // Best-effort bookkeeping AFTER a successful build — must never block or
  // fail the download itself.
  try {
    const { error: stampError } = await admin
      .from("move_in_records")
      .update({ last_exported_at: exportedAt.toISOString() })
      .eq("id", record.id)
      .eq("user_id", user.id);
    if (stampError) {
      console.error("[record/pdf] last_exported_at stamp failed:", stampError);
    }
  } catch (err) {
    console.error("[record/pdf] last_exported_at stamp threw:", err);
  }
  await logAudit({
    action: "record.exported",
    entityType: "move_in_record",
    entityId: record.id,
    actorId: user.id,
    actorEmail: user.email ?? null,
    metadata: {
      photo_count: included.length,
      omitted_photo_count: omittedPhotoCount,
      room_count: pdfRooms.length,
    },
  });

  const filename = `move-in-record-${exportedAt.toISOString().slice(0, 10)}.pdf`;
  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(pdfBytes.byteLength),
      // Photographs of someone's home: never cache anywhere shared.
      "Cache-Control": "no-store",
    },
  });
}
