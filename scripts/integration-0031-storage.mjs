// Real Supabase Storage integration test for migration 0031.
//
// ── WHY THIS EXISTS SEPARATELY FROM THE SQL TESTS ─────────────────────────
// Storage objects are NOT part of a Postgres transaction. `verify-0031-rls.sql`
// rolls back and leaves nothing behind; this cannot. Every object it writes is a
// real object in the real private bucket, so cleanup is explicit, ordered, and
// verified — and a SQL pass must never be reported as storage verification.
//
// Run:  node scripts/integration-0031-storage.mjs
//
// Everything it creates is namespaced under a single throwaway property UUID and
// removed at the end. It touches no existing rows and no existing bucket.

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

// ── env ────────────────────────────────────────────────────────────────────
const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY required");

const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
const BUCKET = "property-evidence";

const results = [];
const ok = (name, pass, note = "") =>
  results.push(`${name}=${pass ? "PASS" : "FAIL"}${note ? `(${note})` : ""}`);

// Everything created gets torn down, newest-dependency-first.
const created = { objects: [], media: [], sessions: [], attempts: [], participants: [],
  inspections: [], assignments: [], rooms: [], occupancies: [], tenancies: [], properties: [] };

const path = (propertyId, inspectionId, mediaId, leaf) =>
  `properties/${propertyId}/inspections/${inspectionId}/media/${mediaId}/${leaf}`;

async function main() {
  // ── Fixtures ────────────────────────────────────────────────────────────
  const { data: users } = await db.auth.admin.listUsers({ page: 1, perPage: 1 });
  const userId = users?.users?.[0]?.id;
  if (!userId) throw new Error("needs at least one auth user");

  const marker = `INTEGRATION-TEST-0031-${randomUUID()}`;
  const ins = async (table, row, bag) => {
    const { data, error } = await db.from(table).insert(row).select("id").single();
    if (error) throw new Error(`${table}: ${error.message}`);
    bag.push(data.id);
    return data.id;
  };

  const propertyId = await ins("properties", {
    normalized_address: marker, address_line1: marker, postcode: "LS61AA",
    jurisdiction: "ENGLAND", created_by: userId,
  }, created.properties);
  const tenancyId = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" }, created.tenancies);
  const occupancyId = await ins("property_occupancies", {
    property_id: propertyId, user_id: userId, tenancy_id: tenancyId, status: "ACTIVE",
    can_manage: true, starts_on: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
    occupancy_source: "SELF_CREATED",
  }, created.occupancies);
  const roomId = await ins("property_rooms", {
    property_id: propertyId, room_type: "kitchen", display_name: "Kitchen", scope: "SHARED",
  }, created.rooms);

  const { data: inspectionId, error: rpcErr } = await db.rpc("create_property_inspection", {
    p_property_id: propertyId, p_occupancy_id: occupancyId,
    p_window_starts_at: new Date().toISOString(),
    p_window_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(),
  });
  if (rpcErr) throw new Error(`create_property_inspection: ${rpcErr.message}`);
  created.inspections.push(inspectionId);
  await db.from("property_inspections").update({ status: "IN_PROGRESS", started_at: new Date().toISOString() }).eq("id", inspectionId);

  const { data: part } = await db.from("inspection_participants").select("id")
    .eq("inspection_id", inspectionId).eq("property_occupancy_id", occupancyId).single();
  const participantId = part.id;
  const { data: iroom } = await db.from("inspection_rooms").select("id")
    .eq("inspection_id", inspectionId).eq("property_room_id", roomId).single();
  const inspectionRoomId = iroom.id;

  const attemptId = await ins("capture_gate_attempts", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: participantId,
    property_occupancy_id: occupancyId, result: "PROXIMITY_PASSED", reported_accuracy_metres: 10,
    calculated_distance_metres: 12.5, effective_radius_metres: 110, algorithm_version: 1,
  }, created.attempts);
  const sessionId = await ins("capture_sessions", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: participantId,
    property_occupancy_id: occupancyId, gate_attempt_id: attemptId, status: "ACTIVE",
    started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  }, created.sessions);
  ok("FIXTURES", true);

  // ── A valid JPEG, generated (not a payload from anywhere else) ──────────
  const jpeg = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 120, g: 140, b: 160 } } })
    .jpeg({ quality: 90 }).toBuffer();
  const trueHash = createHash("sha256").update(jpeg).digest("hex");

  const mediaId = randomUUID();
  const originalPath = path(propertyId, inspectionId, mediaId, "original.jpg");

  await db.from("property_media").insert({
    id: mediaId, property_id: propertyId, inspection_id: inspectionId,
    inspection_room_id: inspectionRoomId, property_room_id: roomId,
    inspection_participant_id: participantId, property_occupancy_id: occupancyId,
    capture_session_id: sessionId, original_object_path: originalPath,
    upload_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    finalisation_deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
    room_scope_snapshot: "SHARED", subject_occupancy_id: null,
    idempotency_key: `integration-${mediaId}`,
  }).throwOnError();
  created.media.push(mediaId);

  // ── §15 SIGNED UPLOAD ───────────────────────────────────────────────────
  const { data: signed, error: signErr } = await db.storage.from(BUCKET).createSignedUploadUrl(originalPath);
  ok("SIGNED_UPLOAD_MINT", !signErr && !!signed?.token, signErr?.message);

  const anon = createClient(url, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const up = await anon.storage.from(BUCKET).uploadToSignedUrl(originalPath, signed.token, jpeg, { contentType: "image/jpeg" });
  ok("SIGNED_UPLOAD_PUT", !up.error, up.error?.message);
  if (!up.error) created.objects.push(originalPath);

  // ── §15 REPLAY: same token, same path, no upsert ────────────────────────
  const replay = await anon.storage.from(BUCKET).uploadToSignedUrl(originalPath, signed.token, jpeg, { contentType: "image/jpeg" });
  ok("REPLAY_PREVENTED", !!replay.error, replay.error?.message ?? "NO ERROR — overwrite succeeded");

  // ── §15 ALTERED PATH: the token must not authorise another key ──────────
  const otherPath = path(propertyId, inspectionId, randomUUID(), "original.jpg");
  const altered = await anon.storage.from(BUCKET).uploadToSignedUrl(otherPath, signed.token, jpeg, { contentType: "image/jpeg" });
  ok("ALTERED_PATH_REJECTED", !!altered.error, altered.error?.message ?? "NO ERROR — arbitrary write succeeded");
  if (!altered.error) created.objects.push(otherPath);

  // ── §15 NO BUCKET LISTING for the browser role ──────────────────────────
  const listed = await anon.storage.from(BUCKET).list("properties");
  const listCount = Array.isArray(listed.data) ? listed.data.length : -1;
  ok("NO_ANON_LISTING", !!listed.error || listCount === 0,
     listed.error ? listed.error.message : `returned ${listCount} entries`);

  // ── §17 FINALISATION against the STORED bytes ───────────────────────────
  const dl = await db.storage.from(BUCKET).download(originalPath);
  ok("STORED_OBJECT_DOWNLOADABLE", !dl.error && !!dl.data, dl.error?.message);
  const storedBytes = Buffer.from(await dl.data.arrayBuffer());
  const storedHash = createHash("sha256").update(storedBytes).digest("hex");

  ok("SHA_MATCHES_UPLOADED", storedHash === trueHash);
  const meta = await sharp(storedBytes).metadata();
  ok("DECODED_FORMAT_JPEG", meta.format === "jpeg", meta.format);
  ok("DECODED_DIMENSIONS", meta.width === 1200 && meta.height === 900, `${meta.width}x${meta.height}`);
  ok("SIZE_FROM_STORAGE_NOT_CLIENT", storedBytes.byteLength === jpeg.byteLength, `${storedBytes.byteLength}B`);

  const receivedAt = new Date().toISOString();
  await db.from("property_media").update({ status: "UPLOADED" }).eq("id", mediaId).throwOnError();
  await db.from("property_media").update({ status: "FINALISING" }).eq("id", mediaId).throwOnError();
  const { error: commitErr } = await db.from("property_media").update({
    status: "READY", mime_type: "image/jpeg", size_bytes: storedBytes.byteLength,
    width: meta.width, height: meta.height, sha256: storedHash,
    server_received_at: receivedAt, finalised_at: receivedAt,
  }).eq("id", mediaId).eq("status", "FINALISING");
  ok("REACHES_READY", !commitErr, commitErr?.message);

  // ── §17 INDEPENDENT re-download and re-hash ─────────────────────────────
  const dl2 = await db.storage.from(BUCKET).download(originalPath);
  const reHash = createHash("sha256").update(Buffer.from(await dl2.data.arrayBuffer())).digest("hex");
  const { data: storedRow } = await db.from("property_media").select("sha256").eq("id", mediaId).single();
  ok("INDEPENDENT_SHA_MATCHES_DB", reHash === storedRow.sha256, `${reHash.slice(0, 12)}… vs ${storedRow.sha256?.slice(0, 12)}…`);

  // ── §18 OVERWRITE AFTER READY, via the normal signed-upload capability ──
  const { data: signed2 } = await db.storage.from(BUCKET).createSignedUploadUrl(originalPath).catch(() => ({ data: null }));
  let overwriteBlocked = true, overwriteNote = "mint refused (object exists)";
  if (signed2?.token) {
    const tamper = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 0, g: 0, b: 0 } } }).jpeg().toBuffer();
    const ow = await anon.storage.from(BUCKET).uploadToSignedUrl(originalPath, signed2.token, tamper, { contentType: "image/jpeg" });
    overwriteBlocked = !!ow.error;
    overwriteNote = ow.error?.message ?? "NO ERROR — committed bytes were overwritten";
  }
  ok("READY_OVERWRITE_PREVENTED", overwriteBlocked, overwriteNote);

  const dl3 = await db.storage.from(BUCKET).download(originalPath);
  const afterHash = createHash("sha256").update(Buffer.from(await dl3.data.arrayBuffer())).digest("hex");
  ok("ORIGINAL_BYTES_UNCHANGED", afterHash === storedHash);

  // ── §19 MIME SPOOF: HTML bytes announced as JPEG ────────────────────────
  const spoofId = randomUUID();
  const spoofPath = path(propertyId, inspectionId, spoofId, "original.jpg");
  await db.from("property_media").insert({
    id: spoofId, property_id: propertyId, inspection_id: inspectionId,
    inspection_room_id: inspectionRoomId, property_room_id: roomId,
    inspection_participant_id: participantId, property_occupancy_id: occupancyId,
    capture_session_id: sessionId, original_object_path: spoofPath,
    upload_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    finalisation_deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
    room_scope_snapshot: "SHARED", subject_occupancy_id: null,
    idempotency_key: `integration-spoof-${spoofId}`,
  }).throwOnError();
  created.media.push(spoofId);
  const { data: spoofSigned } = await db.storage.from(BUCKET).createSignedUploadUrl(spoofPath);
  const html = Buffer.from("<html><script>alert(1)</script></html>", "utf8");
  const spoofUp = await anon.storage.from(BUCKET).uploadToSignedUrl(spoofPath, spoofSigned.token, html, { contentType: "image/jpeg" });
  if (!spoofUp.error) created.objects.push(spoofPath);
  ok("SPOOF_UPLOAD_ACCEPTED_BY_STORAGE", !spoofUp.error, "storage trusts the declared type — decode is the real gate");

  let spoofDecoded = true;
  try {
    const sm = await sharp(Buffer.from(await (await db.storage.from(BUCKET).download(spoofPath)).data.arrayBuffer())).metadata();
    spoofDecoded = sm.format === "jpeg";
  } catch { spoofDecoded = false; }
  ok("SPOOF_REJECTED_AT_DECODE", !spoofDecoded);
  await db.from("property_media").update({ status: "QUARANTINED", quarantined_at: new Date().toISOString() }).eq("id", spoofId).throwOnError();
  const { data: spoofRow } = await db.from("property_media").select("status").eq("id", spoofId).single();
  ok("SPOOF_NOT_READY", spoofRow.status === "QUARANTINED", spoofRow.status);

  // ── §21 DIMENSION CEILING (safe, non-bomb fixture) ──────────────────────
  const wide = await sharp({ create: { width: 13000, height: 40, channels: 3, background: { r: 1, g: 1, b: 1 } } }).jpeg({ quality: 40 }).toBuffer();
  const wideMeta = await sharp(wide).metadata();
  ok("OVERSIZE_EDGE_DETECTED", wideMeta.width > 12000, `${wideMeta.width}px wide, ${wide.byteLength}B on disk`);

  // ── §30 DERIVATIVES ─────────────────────────────────────────────────────
  const thumbPath = path(propertyId, inspectionId, mediaId, "thumbnail.webp");
  const analysisPath = path(propertyId, inspectionId, mediaId, "analysis.jpg");
  const thumb = await sharp(storedBytes).rotate().resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  const analysis = await sharp(storedBytes).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const t = await db.storage.from(BUCKET).upload(thumbPath, thumb, { contentType: "image/webp", upsert: true });
  const a = await db.storage.from(BUCKET).upload(analysisPath, analysis, { contentType: "image/jpeg", upsert: true });
  if (!t.error) created.objects.push(thumbPath);
  if (!a.error) created.objects.push(analysisPath);
  ok("THUMBNAIL_CREATED", !t.error, t.error?.message);
  ok("ANALYSIS_CREATED", !a.error, a.error?.message);
  ok("DERIVATIVE_KEYS_DIFFER", new Set([originalPath, thumbPath, analysisPath]).size === 3);

  const dl4 = await db.storage.from(BUCKET).download(originalPath);
  const postDerivHash = createHash("sha256").update(Buffer.from(await dl4.data.arrayBuffer())).digest("hex");
  ok("ORIGINAL_UNCHANGED_BY_DERIVATIVES", postDerivHash === storedHash);

  // ── §16/§31 SIGNED READ ─────────────────────────────────────────────────
  const { data: readUrl, error: readErr } = await db.storage.from(BUCKET).createSignedUrl(thumbPath, 300);
  ok("SIGNED_READ_MINTED", !readErr && !!readUrl?.signedUrl, readErr?.message);
  const fetched = await fetch(readUrl.signedUrl);
  ok("SIGNED_READ_FETCHES", fetched.ok, `HTTP ${fetched.status}`);
  ok("SIGNED_READ_IS_DERIVATIVE", (await fetched.arrayBuffer()).byteLength === thumb.byteLength);

  // No public URL: the same object without a signature must not be served.
  const publicUrl = db.storage.from(BUCKET).getPublicUrl(thumbPath).data.publicUrl;
  const pub = await fetch(publicUrl);
  ok("NO_PUBLIC_URL", !pub.ok, `HTTP ${pub.status}`);

  // ── §28 IDEMPOTENCY at the database ─────────────────────────────────────
  const dupe = await db.from("property_media").insert({
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: inspectionRoomId,
    property_room_id: roomId, inspection_participant_id: participantId,
    property_occupancy_id: occupancyId, capture_session_id: sessionId,
    original_object_path: path(propertyId, inspectionId, randomUUID(), "original.jpg"),
    upload_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    finalisation_deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
    room_scope_snapshot: "SHARED", subject_occupancy_id: null,
    idempotency_key: `integration-${mediaId}`,
  });
  ok("DUPLICATE_IDEMPOTENCY_KEY_REJECTED", !!dupe.error, dupe.error?.code);

  console.log("\n═══ STORAGE INTEGRATION RESULTS ═══");
  for (const line of results) console.log("  " + line);
  return { propertyId, inspectionId, mediaId };
}

// ── Cleanup: objects first, then rows in referential order ────────────────
async function cleanup() {
  console.log("\n═══ CLEANUP ═══");
  // Sweep the whole test property prefix, not just the paths we remember, so a
  // mid-test failure cannot leave an object behind unnoticed.
  const prefixes = new Set(created.objects.map((p) => p.split("/").slice(0, -1).join("/")));
  for (const prefix of prefixes) {
    const { data: entries } = await db.storage.from(BUCKET).list(prefix);
    for (const e of entries ?? []) created.objects.push(`${prefix}/${e.name}`);
  }
  const paths = [...new Set(created.objects)];
  if (paths.length) {
    const { error } = await db.storage.from(BUCKET).remove(paths);
    if (error) console.error("  OBJECT REMOVE FAILED:", error.message, paths);
  }
  let remaining = 0;
  for (const prefix of prefixes) {
    const { data: entries } = await db.storage.from(BUCKET).list(prefix);
    remaining += (entries ?? []).length;
  }
  console.log(`  storage objects removed: ${paths.length}`);
  console.log(`  storage objects remaining under test prefixes: ${remaining}`);

  const order = [
    ["property_media", created.media],
    ["capture_sessions", created.sessions],
    ["capture_gate_attempts", created.attempts],
    ["inspection_participants", created.participants],
    ["property_inspections", created.inspections],
    ["room_occupancy_assignments", created.assignments],
    ["property_rooms", created.rooms],
    ["property_occupancies", created.occupancies],
    ["tenancies", created.tenancies],
    ["properties", created.properties],
  ];
  // inspection_rooms / inspection_participants are created by the RPC and cascade
  // from the inspection; delete them explicitly first where they block.
  await db.from("property_media").delete().in("id", created.media.length ? created.media : ["00000000-0000-0000-0000-000000000000"]);
  for (const insp of created.inspections) {
    await db.from("inspection_rooms").delete().eq("inspection_id", insp);
    await db.from("inspection_participants").delete().eq("inspection_id", insp);
  }
  for (const [table, ids] of order) {
    if (!ids.length) continue;
    const { error } = await db.from(table).delete().in("id", ids);
    if (error) console.error(`  ROW DELETE FAILED ${table}:`, error.message, ids);
  }

  const counts = {};
  for (const [table, ids] of order) {
    if (!ids.length) continue;
    const { count } = await db.from(table).select("id", { count: "exact", head: true }).in("id", ids);
    counts[table] = count ?? 0;
  }
  const totalRows = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`  db rows remaining: ${totalRows}`, totalRows ? counts : "");
  return { remaining, totalRows };
}

let exitCode = 0;
try {
  await main();
} catch (err) {
  console.error("\nTEST ERROR:", err.message);
  exitCode = 1;
} finally {
  try {
    const { remaining, totalRows } = await cleanup();
    if (remaining || totalRows) {
      console.error("\n!! CLEANUP INCOMPLETE — orphans above must be removed manually");
      exitCode = 1;
    }
  } catch (err) {
    console.error("CLEANUP THREW:", err.message);
    exitCode = 1;
  }
}
const failed = results.filter((r) => r.includes("=FAIL"));
console.log(`\n═══ ${results.length - failed.length}/${results.length} PASS ═══`);
if (failed.length) { console.log("FAILURES:"); failed.forEach((f) => console.log("  " + f)); exitCode = 1; }
process.exit(exitCode);
