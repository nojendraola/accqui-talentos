// Live test of the property-media reaper's predicate and transition.
//
// The dangerous failure mode for a janitor that can delete storage objects is
// reaping something it should not. So the fixtures deliberately include rows it
// MUST leave alone — a fresh PENDING_UPLOAD, a READY, and a QUARANTINED — and
// the test asserts their survival, not just that the stale one went.
//
// Scope note: this exercises the exact SELECT predicate and status transition
// the route runs, plus real object removal. The route's HTTP wrapper (Bearer
// CRON_SECRET, timing-safe compare) is the same already-deployed pattern as
// reap-review-photos and is not re-tested over HTTP here.
//
// Run:  node scripts/integration-0031-reaper.mjs

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const BUCKET = "property-evidence";
const STALE_AFTER_HOURS = 6;

const results = [];
const ok = (n, p, note = "") => results.push(`${n}=${p ? "PASS" : "FAIL"}${note ? `(${note})` : ""}`);
const created = { objects: [], media: [], sessions: [], attempts: [], inspections: [],
  rooms: [], occupancies: [], tenancies: [], properties: [] };

const objPath = (p, i, m) => `properties/${p}/inspections/${i}/media/${m}/original.jpg`;

async function main() {
  const { data: users } = await db.auth.admin.listUsers({ page: 1, perPage: 1 });
  const userId = users.users[0].id;
  const marker = `INTEGRATION-TEST-0031-REAPER-${randomUUID()}`;
  const ins = async (t, row, bag) => {
    const { data, error } = await db.from(t).insert(row).select("id").single();
    if (error) throw new Error(`${t}: ${error.message}`);
    bag.push(data.id); return data.id;
  };

  const propertyId = await ins("properties", { normalized_address: marker, address_line1: marker,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: userId }, created.properties);
  const tenancyId = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" }, created.tenancies);
  const occupancyId = await ins("property_occupancies", { property_id: propertyId, user_id: userId,
    tenancy_id: tenancyId, status: "ACTIVE", can_manage: true,
    starts_on: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
    occupancy_source: "SELF_CREATED" }, created.occupancies);
  const roomId = await ins("property_rooms", { property_id: propertyId, room_type: "kitchen",
    display_name: "Kitchen", scope: "SHARED" }, created.rooms);
  const { data: inspectionId } = await db.rpc("create_property_inspection", {
    p_property_id: propertyId, p_occupancy_id: occupancyId,
    p_window_starts_at: new Date().toISOString(),
    p_window_ends_at: new Date(Date.now() + 14 * 864e5).toISOString() });
  created.inspections.push(inspectionId);
  await db.from("property_inspections").update({ status: "IN_PROGRESS", started_at: new Date().toISOString() }).eq("id", inspectionId);
  const { data: part } = await db.from("inspection_participants").select("id")
    .eq("inspection_id", inspectionId).eq("property_occupancy_id", occupancyId).single();
  const { data: iroom } = await db.from("inspection_rooms").select("id")
    .eq("inspection_id", inspectionId).eq("property_room_id", roomId).single();
  const attemptId = await ins("capture_gate_attempts", { property_id: propertyId, inspection_id: inspectionId,
    inspection_participant_id: part.id, property_occupancy_id: occupancyId, result: "PROXIMITY_PASSED",
    reported_accuracy_metres: 10, calculated_distance_metres: 12.5, effective_radius_metres: 110,
    algorithm_version: 1 }, created.attempts);
  const sessionId = await ins("capture_sessions", { property_id: propertyId, inspection_id: inspectionId,
    inspection_participant_id: part.id, property_occupancy_id: occupancyId, gate_attempt_id: attemptId,
    status: "ACTIVE", started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString() }, created.sessions);

  const jpeg = await sharp({ create: { width: 200, height: 150, channels: 3, background: { r: 9, g: 9, b: 9 } } }).jpeg().toBuffer();
  const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();

  // Four rows: one reapable, three that MUST survive.
  const mk = async (label, status, deadlineIso, extra = {}) => {
    const id = randomUUID();
    const p = objPath(propertyId, inspectionId, id);
    await db.from("property_media").insert({
      id, property_id: propertyId, inspection_id: inspectionId, inspection_room_id: iroom.id,
      property_room_id: roomId, inspection_participant_id: part.id, property_occupancy_id: occupancyId,
      capture_session_id: sessionId, original_object_path: p,
      upload_expires_at: new Date(Date.parse(deadlineIso) - 5 * 60_000).toISOString(),
      finalisation_deadline: deadlineIso, authorized_at: new Date(Date.parse(deadlineIso) - 10 * 60_000).toISOString(),
      room_scope_snapshot: "SHARED", subject_occupancy_id: null,
      idempotency_key: `reaper-${label}-${id}`, ...extra,
    }).throwOnError();
    created.media.push(id);
    await db.storage.from(BUCKET).upload(p, jpeg, { contentType: "image/jpeg", upsert: true });
    created.objects.push(p);
    if (status !== "PENDING_UPLOAD") {
      await db.from("property_media").update({ status: "UPLOADED" }).eq("id", id).throwOnError();
      if (status === "READY") {
        await db.from("property_media").update({ status: "FINALISING" }).eq("id", id).throwOnError();
        await db.from("property_media").update({ status: "READY", sha256: "a".repeat(64),
          mime_type: "image/jpeg", size_bytes: jpeg.byteLength, width: 200, height: 150,
          server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString() })
          .eq("id", id).throwOnError();
      } else if (status === "QUARANTINED") {
        await db.from("property_media").update({ status: "QUARANTINED", quarantined_at: new Date().toISOString() })
          .eq("id", id).throwOnError();
      }
    }
    return { id, path: p };
  };

  const stalePending = await mk("stale", "PENDING_UPLOAD", ago(STALE_AFTER_HOURS + 2));
  const freshPending = await mk("fresh", "PENDING_UPLOAD", new Date(Date.now() + 5 * 60_000).toISOString());
  const readyRow = await mk("ready", "READY", ago(STALE_AFTER_HOURS + 2));
  const quarantined = await mk("quar", "QUARANTINED", ago(STALE_AFTER_HOURS + 2));
  ok("FIXTURES_4_ROWS", true);

  // ── The reaper's exact predicate ────────────────────────────────────────
  const cutoff = new Date(Date.now() - STALE_AFTER_HOURS * 3600_000).toISOString();
  const { data: selected } = await db.from("property_media")
    .select("id, original_object_path")
    .eq("status", "PENDING_UPLOAD")
    .lt("finalisation_deadline", cutoff)
    .in("id", created.media)
    .order("finalisation_deadline", { ascending: true })
    .limit(200);

  const ids = (selected ?? []).map((r) => r.id);
  ok("SELECTS_ONLY_STALE_PENDING", ids.length === 1 && ids[0] === stalePending.id, `${ids.length} selected`);
  ok("READY_NOT_SELECTED", !ids.includes(readyRow.id));
  ok("QUARANTINED_NOT_SELECTED", !ids.includes(quarantined.id));
  ok("FRESH_PENDING_NOT_SELECTED", !ids.includes(freshPending.id));

  // ── Object removal, then the guarded transition ──────────────────────────
  const { error: rmErr } = await db.storage.from(BUCKET).remove([stalePending.path]);
  ok("STALE_OBJECT_REMOVED", !rmErr, rmErr?.message);
  const { data: updated } = await db.from("property_media")
    .update({ status: "FAILED" }).eq("id", stalePending.id).eq("status", "PENDING_UPLOAD").select("id");
  ok("STALE_ROW_TRANSITIONED", (updated ?? []).length === 1);

  // ── Survivors ───────────────────────────────────────────────────────────
  const { data: after } = await db.from("property_media").select("id, status").in("id", created.media);
  const byId = Object.fromEntries(after.map((r) => [r.id, r.status]));
  ok("READY_SURVIVED", byId[readyRow.id] === "READY", byId[readyRow.id]);
  ok("QUARANTINED_SURVIVED", byId[quarantined.id] === "QUARANTINED", byId[quarantined.id]);
  ok("FRESH_PENDING_SURVIVED", byId[freshPending.id] === "PENDING_UPLOAD", byId[freshPending.id]);
  ok("STALE_IS_FAILED", byId[stalePending.id] === "FAILED", byId[stalePending.id]);

  const dlReady = await db.storage.from(BUCKET).download(readyRow.path);
  ok("READY_BYTES_SURVIVED", !dlReady.error && !!dlReady.data, dlReady.error?.message);

  // The guard re-asserts status, so a row that finalised since the read is safe.
  const { data: raced } = await db.from("property_media")
    .update({ status: "FAILED" }).eq("id", readyRow.id).eq("status", "PENDING_UPLOAD").select("id");
  ok("GUARD_BLOCKS_RACED_ROW", (raced ?? []).length === 0);

  console.log("\n═══ REAPER INTEGRATION RESULTS ═══");
  results.forEach((r) => console.log("  " + r));
}

async function cleanup() {
  console.log("\n═══ CLEANUP ═══");
  const prefixes = new Set(created.objects.map((p) => p.split("/").slice(0, -1).join("/")));
  for (const prefix of prefixes) {
    const { data: e } = await db.storage.from(BUCKET).list(prefix);
    for (const x of e ?? []) created.objects.push(`${prefix}/${x.name}`);
  }
  const paths = [...new Set(created.objects)];
  if (paths.length) await db.storage.from(BUCKET).remove(paths);
  let remaining = 0;
  for (const prefix of prefixes) {
    const { data: e } = await db.storage.from(BUCKET).list(prefix);
    remaining += (e ?? []).length;
  }
  await db.from("property_media").delete().in("id", created.media);
  for (const i of created.inspections) {
    await db.from("inspection_rooms").delete().eq("inspection_id", i);
    await db.from("inspection_participants").delete().eq("inspection_id", i);
  }
  for (const [t, ids] of [["capture_sessions", created.sessions], ["capture_gate_attempts", created.attempts],
    ["property_inspections", created.inspections], ["property_rooms", created.rooms],
    ["property_occupancies", created.occupancies], ["tenancies", created.tenancies],
    ["properties", created.properties]]) {
    if (ids.length) { const { error } = await db.from(t).delete().in("id", ids);
      if (error) console.error(`  ROW DELETE FAILED ${t}:`, error.message); }
  }
  const { count } = await db.from("property_media").select("id", { count: "exact", head: true }).in("id", created.media);
  console.log(`  storage objects remaining: ${remaining}`);
  console.log(`  media rows remaining: ${count ?? 0}`);
  return { remaining, rows: count ?? 0 };
}

let code = 0;
try { await main(); } catch (e) { console.error("TEST ERROR:", e.message); code = 1; }
finally {
  const { remaining, rows } = await cleanup();
  if (remaining || rows) { console.error("!! CLEANUP INCOMPLETE"); code = 1; }
}
const failed = results.filter((r) => r.includes("=FAIL"));
console.log(`\n═══ ${results.length - failed.length}/${results.length} PASS ═══`);
failed.forEach((f) => console.log("  FAIL: " + f));
process.exit(failed.length ? 1 : code);
