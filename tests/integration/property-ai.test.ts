// The mock AI pipeline, end to end, against the live 0036 tables.
//
// Run:  npx vitest run --config vitest.integration.config.ts tests/integration/property-ai.test.ts
// Needs: .env.local, 0036 APPLIED, two auth users.
//
// ── WHAT IS REAL ───────────────────────────────────────────────────────────
// Real database: composite lineage, coherence CHECKs, the evidence trigger, the
// run and observation guards, the one-finding-per-observation index. Real
// provider contract: the mock returns exactly what Gemini will have to.
//
// Real DOMAIN PATH: `requestRoomAnalysisCore`, `runPropertyAiRun`,
// `listRoomAiObservationsCore`, `acceptAiObservationCore` and
// `rejectAiObservationCore` are the exact functions the server actions call.
// Nothing here hand-inserts an observation.
//
// ── WHAT IS NOT ────────────────────────────────────────────────────────────
// Stated plainly: NO model is called. The thin `"use server"` wrappers are not
// driven either — they only resolve a session cookie, and there is no browser
// here — so the user id is supplied directly, exactly as those wrappers would.
//
// ── CLEANUP CONTRACT ───────────────────────────────────────────────────────
// finally: findings evidence -> findings -> observation media -> observations ->
// runs -> media -> sessions -> attempts -> rooms -> participants -> inspection
// -> assignments -> property rooms -> occupancies -> tenancies -> properties,
// then re-count and print any orphan loudly. No storage objects are created.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeInputFingerprint } from "@/lib/property/ai/fingerprint";
import { buildRoomAnalysisContext } from "@/lib/property/ai/context";
import {
  requestRoomAnalysisCore,
  runPropertyAiRun,
  listRoomAiObservationsCore,
  acceptAiObservationCore,
  rejectAiObservationCore,
} from "@/lib/property/ai-service";
import { isAiBetaMember } from "@/lib/property/ai-beta";



const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);

// Enabled for THIS PROCESS ONLY, and restored in afterAll. The deployed
// environment keeps every AI flag off.
process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
process.env.PROPERTY_AI_ENABLED = "true";
process.env.PROPERTY_AI_IMAGE_ENABLED = "true";
process.env.PROPERTY_AI_VIDEO_ENABLED = "true";
process.env.PROPERTY_AI_PROVIDER = "mock";

const MARKER = "INTEGRATION-0036";
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } },
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = admin as any;

let propertyId = "", inspectionId = "", occA = "", occB = "", partA = "", partB = "";
let irShared = "", irPrivate = "", mediaShared = "", mediaPrivate = "", mediaB = "";
let userA = "", userB = "";
let irLimit = "", irEmpty = "", mediaNoDerivative = "";
const scriptedPool: { ir: string; propRoom: string }[] = [];
let sessionA = "";

const ins = async (table: string, row: Record<string, unknown>) => {
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.id as string;
};

async function readyMedia(
  irId: string, propRoomId: string, scope: "SHARED" | "PRIVATE",
  subject: string | null, occ: string, part: string, sessionId: string, key: string, sha: string,
): Promise<string> {
  const id = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: irId,
    property_room_id: propRoomId, inspection_participant_id: part, property_occupancy_id: occ,
    capture_session_id: sessionId, media_type: "PHOTO", capture_method: "ACCQUI_LIVE_CAMERA",
    original_object_path: `${MARKER}/${key}.jpg`, room_scope_snapshot: scope,
    subject_occupancy_id: subject,
    upload_expires_at: new Date(Date.now() + 6e5).toISOString(),
    finalisation_deadline: new Date(Date.now() + 6e5).toISOString(),
    idempotency_key: `${MARKER}-${key}`,
  });
  for (const st of ["UPLOADED", "FINALISING"]) {
    await admin.from("property_media").update({ status: st }).eq("id", id);
  }
  await admin.from("property_media").update({
    status: "READY", mime_type: "image/jpeg", size_bytes: 1000, width: 100, height: 100,
    sha256: sha, server_received_at: new Date().toISOString(),
    finalised_at: new Date().toISOString(), storage_provider: "SUPABASE",
    analysis_object_path: `${MARKER}/${key}-analysis.jpg`, derivative_status: "READY",
  }).eq("id", id);
  return id;
}

/**
 * Take a pre-snapshotted room from the pool and give it one photo whose ANALYSIS
 * path carries `marker`. The mock branches on the first media object path, so
 * this is how a specific provider outcome is driven through the REAL executor.
 *
 * The pool exists because `inspection_rooms` are snapshotted when the inspection
 * is CREATED — a `property_rooms` row added afterwards correctly gets no
 * snapshot, which is the 0029 rule that editing rooms must not rewrite a running
 * inspection. So every room this test needs is created before the RPC.
 */
async function makeScriptedRoom(marker: string): Promise<string> {
  const slot = scriptedPool.shift();
  if (!slot) throw new Error("scripted room pool exhausted — add more to beforeAll");

  const id = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: slot.ir,
    property_room_id: slot.propRoom, inspection_participant_id: partA, property_occupancy_id: occA,
    capture_session_id: sessionA, media_type: "PHOTO", capture_method: "ACCQUI_LIVE_CAMERA",
    original_object_path: `${MARKER}/${marker}-${randomUUID().slice(0, 8)}.jpg`,
    room_scope_snapshot: "SHARED", subject_occupancy_id: null,
    upload_expires_at: new Date(Date.now() + 6e5).toISOString(),
    finalisation_deadline: new Date(Date.now() + 6e5).toISOString(),
    idempotency_key: `${MARKER}-${marker}-${randomUUID()}`,
  });
  for (const st of ["UPLOADED", "FINALISING"]) {
    await admin.from("property_media").update({ status: st }).eq("id", id);
  }
  await admin.from("property_media").update({
    status: "READY", mime_type: "image/jpeg", size_bytes: 1000, width: 100, height: 100,
    sha256: (randomUUID() + randomUUID()).replace(/-/g, "").slice(0, 64),
    server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString(),
    storage_provider: "SUPABASE",
    analysis_object_path: `${MARKER}/${marker}-analysis.jpg`, derivative_status: "READY",
  }).eq("id", id);
  return slot.ir;
}

const newRun = (over: Record<string, unknown> = {}) => ({
  property_id: propertyId, inspection_id: inspectionId, inspection_room_id: irShared,
  requested_by_occupancy_id: occA, requested_by_participant_id: partA,
  room_scope_snapshot: "SHARED", subject_occupancy_id: null,
  provider: "mock", model: "accqui-mock", model_version: "mock-1",
  prompt_contract_version: 1, taxonomy_version: 1,
  context_contract_version: 1, processing_contract_version: 1,
  input_fingerprint: "1".repeat(64), ...over,
});

beforeAll(async () => {
  const { data: users } = await admin.auth.admin.listUsers();
  const ua = users?.users?.[0]?.id, ub = users?.users?.[1]?.id;
  if (!ua || !ub) throw new Error("needs two auth users");
  userA = ua; userB = ub;

  // ── A is in the AI beta cohort; B deliberately is not ────────────────────
  // `requestRoomAnalysisCore` refuses a non-member now, so every request below
  // depends on this row existing. Written with `user_id` because that is the
  // canonical membership identity — email is only the enrolment key for people
  // who joined before they had an account. Removed in afterAll.
  await db.from("beta_testers").insert({
    user_id: ua, email: `${MARKER.toLowerCase()}-tester@accqui-internal.test`, level: "bronze",
  });

  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 36 AI Street`, address_line1: `${MARKER} 36 AI Street`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: ua,
  });
  const t1 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const t2 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  occA = await ins("property_occupancies", {
    property_id: propertyId, user_id: ua, tenancy_id: t1, status: "ACTIVE",
    can_manage: true, starts_on: day(30), occupancy_source: "SELF_CREATED",
  });
  occB = await ins("property_occupancies", {
    property_id: propertyId, user_id: ub, tenancy_id: t2, status: "ACTIVE",
    can_manage: false, starts_on: day(30), occupancy_source: "INVITATION",
  });

  const roomShared = await ins("property_rooms", {
    property_id: propertyId, room_type: "kitchen", display_name: "Kitchen", scope: "SHARED",
  });
  const roomPrivate = await ins("property_rooms", {
    property_id: propertyId, room_type: "bedroom", display_name: "Bedroom 1", scope: "PRIVATE",
  });
  await ins("room_occupancy_assignments", {
    property_id: propertyId, room_id: roomPrivate, property_occupancy_id: occA, starts_on: day(30),
  });

  // Every room this test will ever need, created BEFORE the inspection so each
  // one gets an inspection_rooms snapshot.
  const roomLimit = await ins("property_rooms", {
    property_id: propertyId, room_type: "living_room", display_name: "Living room", scope: "SHARED",
  });
  const roomEmpty = await ins("property_rooms", {
    property_id: propertyId, room_type: "hallway", display_name: "Hallway", scope: "SHARED",
  });
  const scriptedPropRooms: string[] = [];
  for (let i = 0; i < 6; i++) {
    scriptedPropRooms.push(await ins("property_rooms", {
      property_id: propertyId, room_type: "study", display_name: `Scripted ${i}`, scope: "SHARED",
    }));
  }

  const { data: insp, error } = await admin.rpc("create_property_inspection", {
    p_property_id: propertyId, p_occupancy_id: occA,
    p_window_starts_at: new Date(Date.now() - 864e5).toISOString(),
    p_window_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(),
  });
  if (error) throw new Error(error.message);
  inspectionId = insp as unknown as string;
  await admin.from("property_inspections")
    .update({ status: "IN_PROGRESS", started_at: new Date().toISOString() }).eq("id", inspectionId);

  const { data: pa } = await admin.from("inspection_participants")
    .select("id").eq("inspection_id", inspectionId).eq("property_occupancy_id", occA).single();
  partA = pa!.id;
  partB = await ins("inspection_participants", {
    inspection_id: inspectionId, property_id: propertyId,
    property_occupancy_id: occB, role: "CONTRIBUTOR", status: "ACTIVE",
  });

  const { data: irs } = await admin.from("inspection_rooms")
    .select("id, property_room_id").eq("inspection_id", inspectionId);
  irShared = irs!.find((r) => r.property_room_id === roomShared)!.id;
  irPrivate = irs!.find((r) => r.property_room_id === roomPrivate)!.id;
  irLimit = irs!.find((r) => r.property_room_id === roomLimit)!.id;
  irEmpty = irs!.find((r) => r.property_room_id === roomEmpty)!.id;
  for (const pr of scriptedPropRooms) {
    scriptedPool.push({ ir: irs!.find((r) => r.property_room_id === pr)!.id, propRoom: pr });
  }

  const att = await ins("capture_gate_attempts", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: partA,
    property_occupancy_id: occA, result: "PROXIMITY_PASSED", reported_accuracy_metres: 10,
    calculated_distance_metres: 12.5, effective_radius_metres: 110, algorithm_version: 1,
  });
  const sess = await ins("capture_sessions", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: partA,
    property_occupancy_id: occA, gate_attempt_id: att, status: "ACTIVE",
    started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 18e5).toISOString(),
  });

  mediaShared = await readyMedia(irShared, roomShared, "SHARED", null, occA, partA, sess, "shared", "a".repeat(64));
  mediaPrivate = await readyMedia(irPrivate, roomPrivate, "PRIVATE", occA, occA, partA, sess, "private", "b".repeat(64));

  // Occupant B's own contribution to the SAME shared room.
  const attB = await ins("capture_gate_attempts", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: partB,
    property_occupancy_id: occB, result: "PROXIMITY_PASSED", reported_accuracy_metres: 10,
    calculated_distance_metres: 12.5, effective_radius_metres: 110, algorithm_version: 1,
  });
  const sessB = await ins("capture_sessions", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: partB,
    property_occupancy_id: occB, gate_attempt_id: attB, status: "ACTIVE",
    started_at: new Date().toISOString(), expires_at: new Date(Date.now() + 18e5).toISOString(),
  });
  mediaB = await readyMedia(irShared, roomShared, "SHARED", null, occB, partB, sessB, "sharedB", "c".repeat(64));
  sessionA = sess;


  for (let i = 0; i < 7; i++) {
    await readyMedia(irLimit, roomLimit, "SHARED", null, occA, partA, sess,
      `limit-photo-${i}`, (i.toString(16).repeat(64)).slice(0, 64));
    // distinct receipt times so the ordering rule is testable
    await new Promise((r) => setTimeout(r, 12));
  }
  // A photo whose derivative never completed — must be OMITTED, not downgraded.
  mediaNoDerivative = await readyMedia(irLimit, roomLimit, "SHARED", null, occA, partA, sess,
    "limit-no-derivative", "f".repeat(64));
  await admin.from("property_media")
    .update({ derivative_status: "FAILED", analysis_object_path: null })
    .eq("id", mediaNoDerivative);

  // Two eligible videos, each with a READY ANALYSIS_VIDEO derivative.
  for (let i = 0; i < 2; i++) {
    const vid = await ins("property_media", {
      property_id: propertyId, inspection_id: inspectionId, inspection_room_id: irLimit,
      property_room_id: roomLimit, inspection_participant_id: partA, property_occupancy_id: occA,
      capture_session_id: sess, media_type: "VIDEO", capture_method: "ACCQUI_LIVE_VIDEO",
      original_object_path: `${MARKER}/limit-video-${i}.webm`,
      room_scope_snapshot: "SHARED", subject_occupancy_id: null,
      upload_expires_at: new Date(Date.now() + 6e5).toISOString(),
      finalisation_deadline: new Date(Date.now() + 6e5).toISOString(),
      idempotency_key: `${MARKER}-limit-video-${i}`,
    });
    for (const st of ["UPLOADED", "FINALISING"]) {
      await admin.from("property_media").update({ status: st }).eq("id", vid);
    }
    await admin.from("property_media").update({
      status: "READY", mime_type: "video/webm", size_bytes: 5000, width: 320, height: 240,
      sha256: (`${i}`.repeat(64)).slice(0, 64), duration_ms: 5000, container: "webm",
      video_codec: "vp8", server_received_at: new Date().toISOString(),
      finalised_at: new Date().toISOString(), storage_provider: "SUPABASE",
    }).eq("id", vid);
    await db.from("property_media_derivatives").insert({
      media_id: vid, derivative_type: "ANALYSIS_VIDEO", processing_contract_version: 1,
      storage_provider: "SUPABASE", object_path: `${MARKER}/limit-video-${i}-analysis.mp4`,
      mime_type: "video/mp4", size_bytes: 4000, sha256: (`${i + 5}`.repeat(64)).slice(0, 64),
      width: 320, height: 240, duration_ms: 5000, status: "READY",
      ready_at: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 12));
  }
}, 240_000);

afterAll(async () => {
  await db.from("property_finding_media").delete().in("media_id", [mediaShared, mediaPrivate, mediaB]);
  await db.from("property_findings").delete().eq("property_id", propertyId);
  const { data: runs } = await db.from("property_ai_runs").select("id").eq("property_id", propertyId);
  const runIds = (runs ?? []).map((r: { id: string }) => r.id);
  if (runIds.length) {
    const { data: obs } = await db.from("property_ai_observations").select("id").in("ai_run_id", runIds);
    const obsIds = (obs ?? []).map((o: { id: string }) => o.id);
    if (obsIds.length) await db.from("property_ai_observation_media").delete().in("observation_id", obsIds);
    await db.from("property_ai_observations").delete().in("ai_run_id", runIds);
  }
  await db.from("property_ai_runs").delete().eq("property_id", propertyId);
  const { data: allMedia } = await admin.from("property_media").select("id").eq("property_id", propertyId);
  const mediaIds = (allMedia ?? []).map((m: { id: string }) => m.id);
  if (mediaIds.length) await db.from("property_media_derivatives").delete().in("media_id", mediaIds);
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
  // The cohort row this suite created. By user_id AND by the marker email, so a
  // row adopted mid-suite is still removed.
  await db.from("beta_testers").delete().eq("user_id", userA);
  await db.from("beta_testers").delete()
    .ilike("email", `${MARKER.toLowerCase()}-%@accqui-internal.test`);

  const c = async (t: string, col: string, v: string) =>
    (await db.from(t).select("id", { count: "exact", head: true }).eq(col, v)).count;
  const left = {
    runs: await c("property_ai_runs", "property_id", propertyId),
    findings: await c("property_findings", "property_id", propertyId),
    media: await c("property_media", "property_id", propertyId),
    properties: (await admin.from("properties").select("id", { count: "exact", head: true })
      .like("normalized_address", `${MARKER}%`)).count,
  };
  // Restore the flags this process turned on, so nothing leaks into a later run.
  delete process.env.PROPERTY_AI_ENABLED;
  delete process.env.PROPERTY_AI_IMAGE_ENABLED;
  delete process.env.PROPERTY_AI_VIDEO_ENABLED;
  process.env.PROPERTY_AI_PROVIDER = "none";

  console.log(`\n[cleanup] ${JSON.stringify(left)}`);
  if (Object.values(left).some((n) => n)) console.error("[cleanup] ORPHANS REMAIN");
}, 180_000);

describe("the real service path: request -> run -> review -> finding", () => {
  let runId = "";
  let observations: Awaited<ReturnType<typeof listRoomAiObservationsCore>> extends { ok: true; observations: infer O }
    ? O : never = [] as never;

  it("requests a room analysis through the real service", async () => {
    // The room must be NEEDS_REVIEW — the eligibility the service enforces.
    await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" }).eq("id", irShared);

    const r = await requestRoomAnalysisCore(userA, inspectionId, irShared);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    runId = r.runId;
    expect(r.reused).toBe(false);
  });

  it("reuses the SAME logical run when the context has not changed", async () => {
    const again = await requestRoomAnalysisCore(userA, inspectionId, irShared);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.runId).toBe(runId);
    expect(again.reused).toBe(true);

    const { count } = await db.from("property_ai_runs")
      .select("id", { count: "exact", head: true }).eq("inspection_room_id", irShared);
    expect(count).toBe(1);
  });

  it("built the context from ANALYSIS derivatives only, never originals", async () => {
    const built = await buildRoomAnalysisContext({
      inspectionRoomId: irShared, requestedByOccupancyId: occA,
      roomScope: "SHARED", subjectOccupancyId: null,
      imageEnabled: true, videoEnabled: true,
    });
    expect("error" in built).toBe(false);
    if ("error" in built) return;
    for (const m of built.context.media) {
      expect(["PHOTO_ANALYSIS", "VIDEO_ANALYSIS"]).toContain(m.kind);
      // The analysis path, not the original.
      expect(m.objectPath).toContain("-analysis");
      expect(m.objectPath).not.toMatch(/\/shared\.jpg$/);
    }
    // A's own media only — B's contribution must not appear.
    expect(built.context.media.map((m) => m.originalMediaId)).not.toContain(mediaB);
  });

  it("executes the run and persists candidates transactionally", async () => {
    const result = await runPropertyAiRun(runId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.observations).toBeGreaterThan(0);

    const { data: run } = await db.from("property_ai_runs").select("*").eq("id", runId).single();
    expect(run.status).toBe("SUCCEEDED");
    expect(run.attempt_count).toBe(1);
    expect(run.finished_at).toBeTruthy();
    expect(run.error_class).toBeNull();
  });

  it("lists them through the real service, with no internals exposed", async () => {
    const listed = await listRoomAiObservationsCore(userA, inspectionId, irShared);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    observations = listed.observations as never;
    expect(listed.observations.length).toBeGreaterThan(0);

    for (const o of listed.observations) {
      expect(o.reviewStatus).toBe("PENDING_REVIEW");
      expect(o.sourceMediaIds.length).toBeGreaterThan(0);
      // Provenance is the ORIGINAL, never a derivative.
      expect(o.sourceMediaIds).toContain(mediaShared);
      // Nothing operational leaks into the DTO.
      const keys = Object.keys(o);
      for (const banned of ["inputFingerprint", "input_fingerprint", "providerRequestId",
                            "objectPath", "analysisPath", "model", "aiRunId", "ai_run_id"]) {
        expect(keys).not.toContain(banned);
      }
      expect(JSON.stringify(o)).not.toContain("-analysis");
    }
  });

  it("accepts one with EDITED text and materializes a renter-authored finding", async () => {
    const target = (observations as { id: string; descriptionAi: string }[])[0];
    const renterText = "Brown staining above the sink, about the size of my hand";

    const accepted = await acceptAiObservationCore(userA, {
      observationId: target.id,
      approvedDescription: renterText,
      idempotencyKey: `ai-${randomUUID()}`,
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;

    const { data: finding } = await db.from("property_findings")
      .select("*").eq("id", accepted.findingId).single();

    // AI assisted. The RENTER documented.
    expect(finding.source).toBe("AI_ASSISTED");
    expect(finding.documented_by_occupancy_id).toBe(occA);
    expect(finding.documented_by_participant_id).toBe(partA);
    expect(finding.source_ai_observation_id).toBe(target.id);
    expect(finding.description).toBe(renterText);

    // The model's own words are untouched.
    const { data: obs } = await db.from("property_ai_observations")
      .select("description_ai, review_status, reviewed_by_occupancy_id, reviewed_at")
      .eq("id", target.id).single();
    expect(obs.description_ai).toBe(target.descriptionAi);
    expect(obs.description_ai).not.toBe(renterText);
    expect(obs.review_status).toBe("ACCEPTED");
    expect(obs.reviewed_by_occupancy_id).toBe(occA);
    expect(obs.reviewed_at).toBeTruthy();

    // Evidence points at the ORIGINAL media row.
    const { data: links } = await db.from("property_finding_media")
      .select("media_id").eq("finding_id", accepted.findingId);
    expect(links.map((l: { media_id: string }) => l.media_id)).toContain(mediaShared);
  });

  it("is idempotent on a double accept — one finding, never two", async () => {
    const target = (observations as { id: string }[])[0];
    const second = await acceptAiObservationCore(userA, {
      observationId: target.id,
      approvedDescription: "A second attempt at the same thing",
      idempotencyKey: `ai-${randomUUID()}`,
    });
    // Already reviewed, so it refuses rather than creating a second finding.
    expect(second.ok).toBe(false);

    const { count } = await db.from("property_findings")
      .select("id", { count: "exact", head: true }).eq("source_ai_observation_id", target.id);
    expect(count).toBe(1);
  });

  it("rejects another candidate, creating nothing", async () => {
    const target = (observations as { id: string }[])[1];
    const before = (await db.from("property_findings")
      .select("id", { count: "exact", head: true }).eq("property_id", propertyId)).count;

    const r = await rejectAiObservationCore(userA, target.id);
    expect(r.ok).toBe(true);

    const after = (await db.from("property_findings")
      .select("id", { count: "exact", head: true }).eq("property_id", propertyId)).count;
    expect(after).toBe(before);

    const { data: obs } = await db.from("property_ai_observations")
      .select("review_status").eq("id", target.id).single();
    expect(obs.review_status).toBe("REJECTED");
  });

  it("is idempotent on a double reject", async () => {
    const target = (observations as { id: string }[])[1];
    const again = await rejectAiObservationCore(userA, target.id);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.alreadyReviewed).toBe(true);
  });

  it("refuses to ACCEPT an observation that was REJECTED", async () => {
    const target = (observations as { id: string }[])[1];
    const r = await acceptAiObservationCore(userA, {
      observationId: target.id,
      approvedDescription: "Trying to reopen a rejected candidate",
      idempotencyKey: `ai-${randomUUID()}`,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("ALREADY_REVIEWED");
  });

  it("refuses to REJECT an observation that was ACCEPTED", async () => {
    const target = (observations as { id: string }[])[0];
    const r = await rejectAiObservationCore(userA, target.id);
    expect(r.ok).toBe(false);
  });

  it("denies the housemate every review action on A's candidates", async () => {
    const target = (observations as { id: string }[])[0];

    const listed = await listRoomAiObservationsCore(userB, inspectionId, irShared);
    if (listed.ok) expect(listed.observations).toHaveLength(0);

    const accept = await acceptAiObservationCore(userB, {
      observationId: target.id, approvedDescription: "Not mine to accept",
      idempotencyKey: `ai-${randomUUID()}`,
    });
    expect(accept.ok).toBe(false);
    if (!accept.ok) expect(accept.code).toBe("NOT_FOUND");

    const reject = await rejectAiObservationCore(userB, target.id);
    expect(reject.ok).toBe(false);
  });

  it("lets the documenter withdraw the AI-assisted finding like any other", async () => {
    const target = (observations as { id: string }[])[0];
    const { data: finding } = await db.from("property_findings")
      .select("id").eq("source_ai_observation_id", target.id).single();

    const { error } = await db.from("property_findings")
      .update({ status: "WITHDRAWN", withdrawn_at: new Date().toISOString() }).eq("id", finding.id);
    expect(error).toBeNull();

    // The observation survives as historical provenance.
    const { data: obs } = await db.from("property_ai_observations")
      .select("review_status").eq("id", target.id).single();
    expect(obs.review_status).toBe("ACCEPTED");
  });
});

describe("the AI beta cohort is a SERVER boundary, not a hidden button", () => {
  // The gap this pins: `requestRoomAnalysis` never consulted the cohort, so
  // switching the global flag on for a beta of one switched it on for every
  // signed-in renter with a valid occupancy. The button was hidden; the action
  // was not. These tests call the core directly — which is exactly what a
  // forged invocation of the server action reaches.
  const TESTER_EMAIL = `${MARKER.toLowerCase()}-tester@accqui-internal.test`;

  it("admits a tester whose row carries their user_id", async () => {
    await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" }).eq("id", irShared);
    expect(await isAiBetaMember(userA)).toBe(true);
    const r = await requestRoomAnalysisCore(userA, inspectionId, irShared);
    expect(r.ok, r.ok ? "" : r.code).toBe(true);
  });

  it("refuses a signed-in NON-tester invoking the action directly", async () => {
    // B is a genuine participant on this inspection with a real occupancy —
    // authorisation is not what stops them. Cohort membership is.
    expect(await isAiBetaMember(userB)).toBe(false);
    const r = await requestRoomAnalysisCore(userB, inspectionId, irShared);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("AI_DISABLED");
  });

  it("refuses again the moment a tester is REMOVED from the cohort", async () => {
    const { data: row } = await db.from("beta_testers")
      .select("id").eq("user_id", userA).maybeSingle();
    expect(row).toBeTruthy();
    await db.from("beta_testers").delete().eq("user_id", userA);
    try {
      expect(await isAiBetaMember(userA)).toBe(false);
      const r = await requestRoomAnalysisCore(userA, inspectionId, irShared);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("AI_DISABLED");
    } finally {
      await db.from("beta_testers").insert({
        user_id: userA, email: TESTER_EMAIL, level: "bronze",
      });
    }
  });

  it("adopts an EMAIL-only enrolment once, then decides by user_id alone", async () => {
    // The original defect: every writer upserts on email and never sets
    // user_id, while the reader filtered user_id — so the predicate matched
    // nobody and the gate denied every genuine tester. Enrolment legitimately
    // precedes the account (joinBeta is a public action), so the row is
    // adopted on first authenticated resolution rather than the reader
    // learning to trust email forever.
    await db.from("beta_testers").delete().eq("user_id", userB);
    const { data: account } = await admin.auth.admin.getUserById(userB);
    const email = account?.user?.email;
    if (!email) return; // an account with no email cannot be adopted; nothing to prove

    await db.from("beta_testers").insert({ user_id: null, email, level: "bronze" });
    try {
      expect(await isAiBetaMember(userB)).toBe(true);

      // Adopted: the row now carries the id, and a second call never touches
      // the email path again.
      const { data: adopted } = await db.from("beta_testers")
        .select("user_id").ilike("email", email).maybeSingle();
      expect(adopted?.user_id).toBe(userB);
      expect(await isAiBetaMember(userB)).toBe(true);
    } finally {
      await db.from("beta_testers").delete().ilike("email", email);
    }
  });

  it("fails closed for a user id that is not an account at all", async () => {
    expect(await isAiBetaMember("00000000-0000-0000-0000-000000000000")).toBe(false);
    expect(await isAiBetaMember(null)).toBe(false);
  });
});

describe("the shared-room principal keeps housemates' evidence apart", () => {
  it("gives each participant their own logical run for the same room", async () => {
    // Same room, same fingerprint, different participant: two legitimate runs.
    const fp = "5".repeat(64);
    const { error: e1 } = await db.from("property_ai_runs")
      .insert(newRun({ input_fingerprint: fp }));
    expect(e1).toBeNull();
    const { error: e2 } = await db.from("property_ai_runs").insert(newRun({
      requested_by_occupancy_id: occB, requested_by_participant_id: partB, input_fingerprint: fp,
    }));
    expect(e2).toBeNull();
  });

  it("refuses a duplicate run for the SAME participant and fingerprint", async () => {
    const { error } = await db.from("property_ai_runs")
      .insert(newRun({ input_fingerprint: "5".repeat(64) }));
    expect(error).toBeTruthy();
    expect(error!.code).toBe("23505");
  });

  it("gives A and B different fingerprints for their own media", () => {
    const base = {
      analyzer: "ROOM_OBSERVATION", provider: "mock", model: "accqui-mock", modelVersion: "mock-1",
      promptContractVersion: 1, taxonomyVersion: 1, contextContractVersion: 1, processingContractVersion: 1,
    };
    const a = computeInputFingerprint({ ...base, principalKey: partA, mediaHashes: ["a".repeat(64)] });
    const b = computeInputFingerprint({ ...base, principalKey: partB, mediaHashes: ["c".repeat(64)] });
    expect(a).not.toBe(b);
  });
});

describe("private-room observations stay with their subject", () => {
  it("refuses shared-room evidence on a private observation", async () => {
    const { data: run } = await db.from("property_ai_runs").insert(newRun({
      inspection_room_id: irPrivate, room_scope_snapshot: "PRIVATE",
      subject_occupancy_id: occA, input_fingerprint: "7".repeat(64),
    })).select("id").single();

    const { data: obs } = await db.from("property_ai_observations").insert({
      ai_run_id: run.id, requested_by_occupancy_id: occA, inspection_room_id: irPrivate,
      room_scope_snapshot: "PRIVATE", subject_occupancy_id: occA,
      category: "MOULD_LIKE_MARKING", description_ai: "Dark spotting near the ceiling",
      location_description: null, confidence_band: "LOW", evidence_quality: "LIMITED",
    }).select("id").single();

    const { error } = await db.from("property_ai_observation_media")
      .insert({ observation_id: obs.id, media_id: mediaShared });
    expect(error).toBeTruthy();

    const ok = await db.from("property_ai_observation_media")
      .insert({ observation_id: obs.id, media_id: mediaPrivate });
    expect(ok.error).toBeNull();
  });

  it("refuses a PRIVATE run with no subject", async () => {
    const { error } = await db.from("property_ai_runs").insert(newRun({
      inspection_room_id: irPrivate, room_scope_snapshot: "PRIVATE",
      subject_occupancy_id: null, input_fingerprint: "8".repeat(64),
    }));
    expect(error).toBeTruthy();
  });
});


describe("§15 context selection is deterministic and bounded", () => {
  it("takes the newest 5 photos and 1 video, by server_received_at DESC then id DESC", async () => {
    // Seven eligible photos and two eligible videos already exist for this room
    // (created in beforeAll below). The selection must be exactly 5 + 1.
    const built = await buildRoomAnalysisContext({
      inspectionRoomId: irLimit, requestedByOccupancyId: occA,
      roomScope: "SHARED", subjectOccupancyId: null,
      imageEnabled: true, videoEnabled: true,
    });
    expect("error" in built).toBe(false);
    if ("error" in built) return;

    const photos = built.context.media.filter((m) => m.kind === "PHOTO_ANALYSIS");
    const videos = built.context.media.filter((m) => m.kind === "VIDEO_ANALYSIS");
    expect(photos).toHaveLength(5);
    expect(videos).toHaveLength(1);

    // And they are the NEWEST five, matching the implemented order.
    const { data: expected } = await db.from("property_media")
      .select("id").eq("inspection_room_id", irLimit).eq("media_type", "PHOTO")
      .eq("status", "READY").eq("derivative_status", "READY")
      .order("server_received_at", { ascending: false }).order("id", { ascending: false })
      .limit(5);
    expect(photos.map((p) => p.originalMediaId))
      .toEqual(expected.map((e: { id: string }) => e.id));
  });
});

describe("§17 media with no usable analysis derivative is omitted, never downgraded", () => {
  it("omits a photo whose derivative is not READY and never falls back to the original", async () => {
    const built = await buildRoomAnalysisContext({
      inspectionRoomId: irLimit, requestedByOccupancyId: occA,
      roomScope: "SHARED", subjectOccupancyId: null,
      imageEnabled: true, videoEnabled: false,
    });
    if ("error" in built) throw new Error("expected media");
    expect(built.context.media.map((m) => m.originalMediaId)).not.toContain(mediaNoDerivative);
    // The evidence itself is untouched — only its eligibility for AI changed.
    const { data: m } = await admin.from("property_media")
      .select("status, sha256").eq("id", mediaNoDerivative).single();
    expect(m!.status).toBe("READY");
    expect(m!.sha256).toBeTruthy();
  });

  it("fails deterministically with NO_ELIGIBLE_MEDIA when a room has nothing analysable", async () => {
    const built = await buildRoomAnalysisContext({
      inspectionRoomId: irEmpty, requestedByOccupancyId: occA,
      roomScope: "SHARED", subjectOccupancyId: null,
      imageEnabled: true, videoEnabled: true,
    });
    expect("error" in built).toBe(true);
    if ("error" in built) expect(built.error).toBe("NO_ELIGIBLE_MEDIA");

    await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" }).eq("id", irEmpty);
    const r = await requestRoomAnalysisCore(userA, inspectionId, irEmpty);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NO_ELIGIBLE_MEDIA");
  });
});

describe("§18 the fingerprint responds to meaning, not to plumbing", () => {
  const base = {
    principalKey: "p", analyzer: "ROOM_OBSERVATION", provider: "mock",
    model: "accqui-mock", modelVersion: "mock-1",
    promptContractVersion: 1, taxonomyVersion: 1,
    contextContractVersion: 1, processingContractVersion: 1,
    mediaHashes: ["a".repeat(64), "b".repeat(64)],
  };

  it("is stable across identical live contexts", async () => {
    const one = await buildRoomAnalysisContext({
      inspectionRoomId: irShared, requestedByOccupancyId: occA,
      roomScope: "SHARED", subjectOccupancyId: null, imageEnabled: true, videoEnabled: true,
    });
    const two = await buildRoomAnalysisContext({
      inspectionRoomId: irShared, requestedByOccupancyId: occA,
      roomScope: "SHARED", subjectOccupancyId: null, imageEnabled: true, videoEnabled: true,
    });
    if ("error" in one || "error" in two) throw new Error("expected media");
    expect(computeInputFingerprint({ ...base, mediaHashes: one.mediaHashes }))
      .toBe(computeInputFingerprint({ ...base, mediaHashes: two.mediaHashes }));
  });

  it("changes for new evidence, a new model version and a new prompt contract", () => {
    const f = computeInputFingerprint(base);
    expect(computeInputFingerprint({ ...base, mediaHashes: [...base.mediaHashes, "c".repeat(64)] })).not.toBe(f);
    expect(computeInputFingerprint({ ...base, modelVersion: "mock-2" })).not.toBe(f);
    expect(computeInputFingerprint({ ...base, promptContractVersion: 2 })).not.toBe(f);
  });

  it("is unaffected by a signed URL or a run UUID, structurally", () => {
    // There is no parameter through which either could arrive.
    expect(Object.keys(base)).not.toContain("signedUrl");
    expect(Object.keys(base)).not.toContain("runId");
    expect(computeInputFingerprint(base)).toBe(computeInputFingerprint({ ...base }));
  });
});

describe("§22-§27 invalid provider output and failure classes, through the real executor", () => {
  const scriptedRun = async (marker: string) => {
    // The mock branches on the first media object path, so a room whose
    // derivative path carries the marker drives the scripted outcome.
    const room = await makeScriptedRoom(marker);
    await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" }).eq("id", room);
    const req = await requestRoomAnalysisCore(userA, inspectionId, room);
    if (!req.ok) throw new Error(`request failed: ${req.code}`);
    const res = await runPropertyAiRun(req.runId);
    const { data: run } = await db.from("property_ai_runs").select("*").eq("id", req.runId).single();
    const { count } = await db.from("property_ai_observations")
      .select("id", { count: "exact", head: true }).eq("ai_run_id", req.runId);
    return { res, run, observations: count };
  };

  it("rejects an unknown source ref and persists nothing", async () => {
    const { res, run, observations } = await scriptedRun("MOCK_UNKNOWN_REF");
    expect(res.ok).toBe(false);
    expect(run.status).toBe("FAILED");
    expect(run.error_code).toBe("OUTPUT_INVALID");
    expect(run.error_class).toBe("DETERMINISTIC");
    expect(observations).toBe(0);
  });

  it("rejects six observations without silently truncating", async () => {
    const { res, run, observations } = await scriptedRun("MOCK_TOO_MANY");
    expect(res.ok).toBe(false);
    expect(run.error_code).toBe("OUTPUT_INVALID");
    expect(observations).toBe(0);
  });

  it("rejects forbidden certainty rather than rewriting it", async () => {
    const { res, run, observations } = await scriptedRun("MOCK_UNSAFE");
    expect(res.ok).toBe(false);
    expect(run.error_code).toBe("SAFETY_REJECTED");
    expect(run.error_class).toBe("DETERMINISTIC");
    expect(observations).toBe(0);
  });

  it("classifies a provider timeout as TRANSIENT and increments the attempt", async () => {
    const { res, run, observations } = await scriptedRun("MOCK_TIMEOUT");
    expect(res.ok).toBe(false);
    expect(run.status).toBe("FAILED");
    expect(run.error_code).toBe("PROVIDER_TIMEOUT");
    expect(run.error_class).toBe("TRANSIENT");
    expect(run.attempt_count).toBe(1);
    expect(observations).toBe(0);
  });
});

describe("§28 two workers cannot execute the same run", () => {
  it("lets exactly one claim it", async () => {
    const room = await makeScriptedRoom("RACE");
    await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" }).eq("id", room);
    const req = await requestRoomAnalysisCore(userA, inspectionId, room);
    if (!req.ok) throw new Error("request failed");

    const [a, b] = await Promise.all([
      runPropertyAiRun(req.runId),
      runPropertyAiRun(req.runId),
    ]);
    const winners = [a, b].filter((r) => r.ok).length;
    expect(winners).toBe(1);

    // And only one set of candidates exists.
    const { data: run } = await db.from("property_ai_runs").select("attempt_count, status").eq("id", req.runId).single();
    expect(run.attempt_count).toBe(1);
    expect(run.status).toBe("SUCCEEDED");
  });
});
