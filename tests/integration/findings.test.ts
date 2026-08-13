// REAL findings integration: live 0035 tables, real domain fixtures.
//
// Run:  npx vitest run --config vitest.integration.config.ts tests/integration/findings.test.ts
// Needs: .env.local, migration 0035 APPLIED, and at least two auth users.
//
// ── WHAT IS FAITHFUL ───────────────────────────────────────────────────────
// The database is real: real composite FKs, real coherence CHECKs, real
// evidence-lineage trigger, real withdrawal guard. Everything asserted here is
// the database refusing or accepting, not a mock.
//
// ── WHAT IS NOT ────────────────────────────────────────────────────────────
// Stated plainly: the server ACTIONS are not exercised, because they call
// `supabaseServer()` for the session cookie and there is no browser here. So
// this proves the SCHEMA and the domain rules, and the action-level
// authorisation (inspection state, participant eligibility, private-room
// authority) is covered by tests/unit/findings.test.ts plus
// scripts/verify-0035-rls.sql. A pass here is NOT proof that the actions
// authorise correctly.
//
// ── CLEANUP CONTRACT (written before anything is created) ─────────────────
//   finally:
//     1. delete rows in referential order:
//        property_finding_media → property_findings → property_media →
//        capture_sessions → capture_gate_attempts → inspection_rooms →
//        inspection_participants → property_inspections →
//        room_occupancy_assignments → property_rooms → property_occupancies →
//        tenancies → properties
//     2. re-count and PRINT any orphan loudly
//   This test creates NO storage objects — findings are text, and the media rows
//   it links are database-only fixtures with no bytes behind them.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);

const MARKER = "INTEGRATION-0035";
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// 0035 is applied and types are regenerated, so the findings tables bind to the
// generated schema like everything else. `db` remains as an alias only because
// the fixtures below were written against it.
const db = admin;

let propertyId = "";
let otherPropertyId = "";
let inspectionId = "";
let occupancyA = "";
let occupancyB = "";
let participantA = "";
let participantB = "";
let sharedRoomId = "";
let privateRoomId = "";
let sharedMediaId = "";
let privateMediaId = "";

const ins = async (table: string, row: Record<string, unknown>) => {
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.id as string;
};

async function makeReadyMedia(
  inspectionRoomId: string,
  propertyRoomId: string,
  scope: "SHARED" | "PRIVATE",
  subject: string | null,
  key: string,
  sessionId: string,
): Promise<string> {
  const id = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId,
    inspection_room_id: inspectionRoomId, property_room_id: propertyRoomId,
    inspection_participant_id: participantA, property_occupancy_id: occupancyA,
    capture_session_id: sessionId, media_type: "PHOTO", capture_method: "ACCQUI_LIVE_CAMERA",
    original_object_path: `${MARKER}/${key}.jpg`, room_scope_snapshot: scope,
    subject_occupancy_id: subject,
    upload_expires_at: new Date(Date.now() + 600000).toISOString(),
    finalisation_deadline: new Date(Date.now() + 600000).toISOString(),
    idempotency_key: `${MARKER}-${key}`,
  });
  for (const st of ["UPLOADED", "FINALISING"]) {
    await admin.from("property_media").update({ status: st }).eq("id", id);
  }
  await admin.from("property_media").update({
    status: "READY", mime_type: "image/jpeg", size_bytes: 1000, width: 100, height: 100,
    sha256: "a".repeat(64), server_received_at: new Date().toISOString(),
    finalised_at: new Date().toISOString(), storage_provider: "SUPABASE",
  }).eq("id", id);
  return id;
}

beforeAll(async () => {
  const { data: users } = await admin.auth.admin.listUsers();
  const ua = users?.users?.[0]?.id;
  const ub = users?.users?.[1]?.id;
  if (!ua || !ub) throw new Error("needs at least two auth users");

  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 35 Finding Street`, address_line1: `${MARKER} 35 Finding Street`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: ua,
  });
  otherPropertyId = await ins("properties", {
    normalized_address: `${MARKER} 99 Other Street`, address_line1: `${MARKER} 99 Other Street`,
    postcode: "LS61AB", jurisdiction: "ENGLAND", created_by: ua,
  });

  const t1 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const t2 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  occupancyA = await ins("property_occupancies", {
    property_id: propertyId, user_id: ua, tenancy_id: t1, status: "ACTIVE", can_manage: true,
    starts_on: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
    occupancy_source: "SELF_CREATED",
  });
  occupancyB = await ins("property_occupancies", {
    property_id: propertyId, user_id: ub, tenancy_id: t2, status: "ACTIVE", can_manage: false,
    starts_on: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
    occupancy_source: "INVITATION",
  });

  sharedRoomId = await ins("property_rooms", {
    property_id: propertyId, room_type: "kitchen", display_name: "Kitchen", scope: "SHARED",
  });
  privateRoomId = await ins("property_rooms", {
    property_id: propertyId, room_type: "bedroom", display_name: "Bedroom 1", scope: "PRIVATE",
  });
  await ins("room_occupancy_assignments", {
    property_id: propertyId, room_id: privateRoomId, property_occupancy_id: occupancyA,
    starts_on: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
  });

  const { data: insp, error: inspErr } = await admin.rpc("create_property_inspection", {
    p_property_id: propertyId, p_occupancy_id: occupancyA,
    p_window_starts_at: new Date(Date.now() - 864e5).toISOString(),
    p_window_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(),
  });
  if (inspErr) throw new Error(`create_property_inspection: ${inspErr.message}`);
  inspectionId = insp as unknown as string;
  await admin.from("property_inspections")
    .update({ status: "IN_PROGRESS", started_at: new Date().toISOString() }).eq("id", inspectionId);

  const { data: pa } = await admin.from("inspection_participants")
    .select("id").eq("inspection_id", inspectionId).eq("property_occupancy_id", occupancyA).single();
  participantA = pa!.id;
  participantB = await ins("inspection_participants", {
    inspection_id: inspectionId, property_id: propertyId,
    property_occupancy_id: occupancyB, role: "CONTRIBUTOR", status: "ACTIVE",
  });

  const { data: irs } = await admin.from("inspection_rooms")
    .select("id, property_room_id").eq("inspection_id", inspectionId);
  const irShared = irs!.find((r) => r.property_room_id === sharedRoomId)!.id;
  const irPrivate = irs!.find((r) => r.property_room_id === privateRoomId)!.id;
  sharedRoomId = irShared;   // from here on these hold INSPECTION room ids
  privateRoomId = irPrivate;

  const attemptId = await ins("capture_gate_attempts", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: participantA,
    property_occupancy_id: occupancyA, result: "PROXIMITY_PASSED", reported_accuracy_metres: 10,
    calculated_distance_metres: 12.5, effective_radius_metres: 110, algorithm_version: 1,
  });
  const sessionId = await ins("capture_sessions", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: participantA,
    property_occupancy_id: occupancyA, gate_attempt_id: attemptId, status: "ACTIVE",
    started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 30 * 60000).toISOString(),
  });

  const { data: rooms } = await admin.from("inspection_rooms")
    .select("id, property_room_id").eq("inspection_id", inspectionId);
  const sharedPropRoom = rooms!.find((r) => r.id === sharedRoomId)!.property_room_id;
  const privatePropRoom = rooms!.find((r) => r.id === privateRoomId)!.property_room_id;

  sharedMediaId = await makeReadyMedia(sharedRoomId, sharedPropRoom, "SHARED", null, "shared", sessionId);
  privateMediaId = await makeReadyMedia(privateRoomId, privatePropRoom, "PRIVATE", occupancyA, "private", sessionId);
}, 120_000);

afterAll(async () => {
  await db.from("property_finding_media").delete().in("media_id", [sharedMediaId, privateMediaId]);
  await db.from("property_findings").delete().eq("property_id", propertyId);
  await admin.from("property_media").delete().eq("property_id", propertyId);
  await admin.from("capture_sessions").delete().eq("property_id", propertyId);
  await admin.from("capture_gate_attempts").delete().eq("property_id", propertyId);
  await admin.from("inspection_rooms").delete().eq("inspection_id", inspectionId);
  await admin.from("inspection_participants").delete().eq("inspection_id", inspectionId);
  await admin.from("property_inspections").delete().eq("property_id", propertyId);
  await admin.from("room_occupancy_assignments").delete().eq("property_id", propertyId);
  await admin.from("property_rooms").delete().eq("property_id", propertyId);
  await admin.from("property_occupancies").delete().eq("property_id", propertyId);
  await admin.from("tenancies").delete().eq("property_id", propertyId);
  await admin.from("properties").delete().like("normalized_address", `${MARKER}%`);

  const { count: findings } = await db.from("property_findings")
    .select("id", { count: "exact", head: true }).eq("property_id", propertyId);
  const { count: props } = await admin.from("properties")
    .select("id", { count: "exact", head: true }).like("normalized_address", `${MARKER}%`);
  console.log(`\n[cleanup] findings=${findings} properties=${props}`);
  if (findings || props) console.error("[cleanup] ORPHANS REMAIN — investigate");
}, 120_000);

const newFinding = (over: Record<string, unknown> = {}) => ({
  property_id: propertyId,
  inspection_id: inspectionId,
  inspection_room_id: sharedRoomId,
  documented_by_occupancy_id: occupancyA,
  documented_by_participant_id: participantA,
  room_scope_snapshot: "SHARED",
  subject_occupancy_id: null,
  category: "WATER_STAIN",
  description: "Brown mark above the sink",
  idempotency_key: `k-${randomUUID()}`,
  ...over,
});

describe("creating findings", () => {
  it("accepts a SHARED finding with no media at all", async () => {
    // A renter may legitimately document a smell, a draught or a missing item.
    // Requiring a photograph would let the evidence model decide what counts as
    // a condition.
    const { data, error } = await db.from("property_findings")
      .insert(newFinding()).select("*").single();
    expect(error).toBeNull();
    expect(data!.status).toBe("DOCUMENTED");
    expect(data!.source).toBe("MANUAL");
    expect(data!.withdrawn_at).toBeNull();
  });

  it("accepts a PRIVATE finding with its subject pinned", async () => {
    const { error } = await db.from("property_findings").insert(newFinding({
      inspection_room_id: privateRoomId, room_scope_snapshot: "PRIVATE",
      subject_occupancy_id: occupancyA, category: "DAMP_OR_MOISTURE_MARKING",
      description: "Damp patch behind the wardrobe",
    }));
    expect(error).toBeNull();
  });

  it("refuses a PRIVATE finding with no subject", async () => {
    const { error } = await db.from("property_findings").insert(newFinding({
      inspection_room_id: privateRoomId, room_scope_snapshot: "PRIVATE", subject_occupancy_id: null,
    }));
    expect(error).toBeTruthy();
  });

  it("refuses a SHARED finding that names a subject", async () => {
    const { error } = await db.from("property_findings")
      .insert(newFinding({ subject_occupancy_id: occupancyA }));
    expect(error).toBeTruthy();
  });

  it("refuses a finding whose scope disagrees with its room", async () => {
    // The composite FK to inspection_rooms(id, room_scope).
    const { error } = await db.from("property_findings").insert(newFinding({
      room_scope_snapshot: "PRIVATE", subject_occupancy_id: occupancyA,
    }));
    expect(error).toBeTruthy();
  });

  it("refuses a participant/occupancy pair that do not belong together", async () => {
    const { error } = await db.from("property_findings")
      .insert(newFinding({ documented_by_occupancy_id: occupancyB }));
    expect(error).toBeTruthy();
  });

  it("refuses a cross-property finding", async () => {
    const { error } = await db.from("property_findings")
      .insert(newFinding({ property_id: otherPropertyId }));
    expect(error).toBeTruthy();
  });

  it("refuses an unknown category", async () => {
    const { error } = await db.from("property_findings")
      .insert(newFinding({ category: "TOXIC_MOULD" }));
    expect(error).toBeTruthy();
  });

  it("refuses an AI source before observations exist", async () => {
    const { error } = await db.from("property_findings")
      .insert(newFinding({ source: "AI_ASSISTED" }));
    expect(error).toBeTruthy();
  });

  it("deduplicates a repeated submission by idempotency key", async () => {
    const key = `k-${randomUUID()}`;
    const first = await db.from("property_findings").insert(newFinding({ idempotency_key: key }));
    expect(first.error).toBeNull();
    const second = await db.from("property_findings").insert(newFinding({ idempotency_key: key }));
    expect(second.error).toBeTruthy();
    expect(second.error!.code).toBe("23505");
  });
});

describe("evidence linkage", () => {
  let findingId = "";

  it("links media from the same room", async () => {
    const { data } = await db.from("property_findings")
      .insert(newFinding({ description: "For linking" })).select("id").single();
    findingId = data!.id;
    const { error } = await db.from("property_finding_media")
      .insert({ finding_id: findingId, media_id: sharedMediaId });
    expect(error).toBeNull();
  });

  it("refuses private media on a shared finding", async () => {
    const { error } = await db.from("property_finding_media")
      .insert({ finding_id: findingId, media_id: privateMediaId });
    expect(error).toBeTruthy();
  });

  it("refuses a duplicate link", async () => {
    const { error } = await db.from("property_finding_media")
      .insert({ finding_id: findingId, media_id: sharedMediaId });
    expect(error).toBeTruthy();
  });

  it("keeps the link pointed at the ORIGINAL media row", async () => {
    const { data } = await db.from("property_finding_media")
      .select("media_id").eq("finding_id", findingId).single();
    expect(data!.media_id).toBe(sharedMediaId);
    const { data: media } = await admin.from("property_media")
      .select("id, status, sha256").eq("id", sharedMediaId).single();
    expect(media!.status).toBe("READY");
    expect(media!.sha256).toBe("a".repeat(64));
  });
});

describe("withdrawal", () => {
  it("withdraws without deleting anything", async () => {
    const { data: f } = await db.from("property_findings")
      .insert(newFinding({ description: "To withdraw" })).select("id").single();
    await db.from("property_finding_media").insert({ finding_id: f!.id, media_id: sharedMediaId });

    const { error } = await db.from("property_findings")
      .update({ status: "WITHDRAWN", withdrawn_at: new Date().toISOString() }).eq("id", f!.id);
    expect(error).toBeNull();

    const { data: after } = await db.from("property_findings").select("*").eq("id", f!.id).single();
    expect(after!.status).toBe("WITHDRAWN");
    expect(after!.withdrawn_at).toBeTruthy();
    // The row, its evidence link and the media all survive.
    const { count: links } = await db.from("property_finding_media")
      .select("id", { count: "exact", head: true }).eq("finding_id", f!.id);
    expect(links).toBe(1);
    const { data: media } = await admin.from("property_media").select("id").eq("id", sharedMediaId).single();
    expect(media).toBeTruthy();
  });

  it("refuses to un-withdraw", async () => {
    const { data: f } = await db.from("property_findings")
      .insert(newFinding({ description: "Stays withdrawn" })).select("id").single();
    await db.from("property_findings")
      .update({ status: "WITHDRAWN", withdrawn_at: new Date().toISOString() }).eq("id", f!.id);
    const { error } = await db.from("property_findings")
      .update({ status: "DOCUMENTED", withdrawn_at: null }).eq("id", f!.id);
    expect(error).toBeTruthy();
  });
});

describe("authorship is immutable", () => {
  it("refuses to move a finding to another room or another author", async () => {
    const { data: f } = await db.from("property_findings")
      .insert(newFinding({ description: "Immutable" })).select("id").single();

    const moved = await db.from("property_findings")
      .update({ inspection_room_id: privateRoomId }).eq("id", f!.id);
    expect(moved.error).toBeTruthy();

    const reattributed = await db.from("property_findings")
      .update({ documented_by_occupancy_id: occupancyB }).eq("id", f!.id);
    expect(reattributed.error).toBeTruthy();
  });
});

describe("listing", () => {
  it("returns the documenter's findings for this inspection", async () => {
    const { data } = await db.from("property_findings")
      .select("id, status").eq("inspection_id", inspectionId)
      .eq("documented_by_occupancy_id", occupancyA);
    expect(data!.length).toBeGreaterThan(0);
    // Both live and withdrawn are returned; the caller decides what to show.
    expect(data!.some((f) => f.status === "WITHDRAWN")).toBe(true);
    expect(data!.some((f) => f.status === "DOCUMENTED")).toBe(true);
  });

  it("finds nothing authored by the other occupancy", async () => {
    const { count } = await db.from("property_findings")
      .select("id", { count: "exact", head: true })
      .eq("inspection_id", inspectionId).eq("documented_by_occupancy_id", occupancyB);
    expect(count).toBe(0);
  });
});
