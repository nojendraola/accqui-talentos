// Remote AI execution: claim → freeze → callback, against the LIVE database.
//
// No Vertex calls and no Cloud Run invocation here — the model path was proved
// in tests/integration/gemini-provider.test.ts and against the deployed worker.
// What this file proves is the part that only exists because execution moved to
// another process: that `m1` still means what it meant at dispatch, that the
// callback credential behaves like a capability, and that a lost callback does
// not buy the same answer twice.
//
// Synthetic rows under an integration marker. Cleaned up in `afterAll`.

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AI_CALLBACK_TTL_SECONDS,
  claimAiRunForDispatch,
  completeAiRunFromCallback,
  reapStaleAiRuns,
  sha256Hex,
} from "@/lib/property/ai-remote";
import { AI_WORKER_CONTRACT_VERSION, AI_WORKER_VERSION } from "@/lib/property/ai/worker-contract";
import { GEMINI_MODEL, GEMINI_MODEL_VERSION } from "@/lib/property/ai/providers/gemini-contract";
import { PROPERTY_EVIDENCE_BUCKET } from "@/lib/property/media";

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
process.env.PROPERTY_AI_CALLBACK_URL = "https://accqui.com/api/internal/property-ai-callback";
// `claimAiRunForDispatch` now refuses while the feature is switched off — the
// kill switch used to stop new REQUESTS while already-QUEUED runs kept being
// claimed, dispatched and billed. This suite exercises the dispatch path, so it
// must turn the feature on explicitly. If this line is ever deleted, every
// claim below returns PROVIDER_UNAVAILABLE, which is the switch working.
process.env.PROPERTY_AI_ENABLED = "true";

const MARKER = "REMOTE-AI-INT";
const FIXTURES = join(process.cwd(), "tests/fixtures/ai-spike");

const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } },
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = admin as any;

let propertyId = "", inspectionId = "", occA = "", occB = "", partA = "", partB = "";
let sessA = "", sessB = "", userA = "";
const rooms: Record<string, { ir: string; propRoom: string }> = {};
const uploaded: string[] = [];

const ins = async (table: string, row: Record<string, unknown>) => {
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.id as string;
};

async function put(file: string, key: string): Promise<string> {
  const path = `${MARKER}/${key}`;
  const { error } = await admin.storage.from(PROPERTY_EVIDENCE_BUCKET)
    .upload(path, readFileSync(join(FIXTURES, file)),
      { contentType: file.endsWith(".mp4") ? "video/mp4" : "image/jpeg", upsert: true });
  if (error) throw new Error(`upload: ${error.message}`);
  uploaded.push(path);
  return path;
}

async function photo(roomKey: string, fixture: string, key: string, occ = occA, part = partA, sess = sessA) {
  const slot = rooms[roomKey];
  const analysisPath = await put(fixture, `${key}-analysis.jpg`);
  const id = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: slot.ir,
    property_room_id: slot.propRoom, inspection_participant_id: part, property_occupancy_id: occ,
    capture_session_id: sess, media_type: "PHOTO", capture_method: "ACCQUI_LIVE_CAMERA",
    original_object_path: `${MARKER}/${key}-orig.jpg`, room_scope_snapshot: "SHARED",
    subject_occupancy_id: null,
    upload_expires_at: new Date(Date.now() + 6e5).toISOString(),
    finalisation_deadline: new Date(Date.now() + 6e5).toISOString(),
    idempotency_key: `${MARKER}-${key}-${randomUUID()}`,
  });
  for (const st of ["UPLOADED", "FINALISING"]) {
    const { error } = await admin.from("property_media").update({ status: st }).eq("id", id);
    if (error) throw new Error(`${st}: ${error.message}`);
  }
  const { error } = await admin.from("property_media").update({
    status: "READY", mime_type: "image/jpeg", size_bytes: 1000, width: 1600, height: 1200,
    sha256: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
    server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString(),
    storage_provider: "SUPABASE", analysis_object_path: analysisPath, derivative_status: "READY",
  }).eq("id", id);
  if (error) throw new Error(`READY: ${error.message}`);
  await new Promise((r) => setTimeout(r, 15));
  return id;
}

const newRun = (roomKey: string, occ = occA, part = partA) => ins("property_ai_runs", {
  property_id: propertyId, inspection_id: inspectionId, inspection_room_id: rooms[roomKey].ir,
  requested_by_occupancy_id: occ, requested_by_participant_id: part,
  room_scope_snapshot: "SHARED", subject_occupancy_id: null, analyzer: "ROOM_OBSERVATION",
  provider: "gemini", model: GEMINI_MODEL, model_version: GEMINI_MODEL_VERSION,
  prompt_contract_version: 1, taxonomy_version: 1, context_contract_version: 1,
  processing_contract_version: 1,
  input_fingerprint: createHash("sha256").update(randomUUID()).digest("hex"),
});

const callbackBody = (runId: string, over: Record<string, unknown> = {}) => ({
  workerContractVersion: AI_WORKER_CONTRACT_VERSION,
  workerVersion: AI_WORKER_VERSION,
  runId, provider: "gemini", model: GEMINI_MODEL, modelVersion: GEMINI_MODEL_VERSION,
  outcome: "SUCCEEDED",
  finishReason: "STOP",
  response: {
    observations: [{
      candidate_ref: "c1", source_media_refs: ["m1"],
      category: "WATER_STAIN_LIKE",
      description: "A brown mark on the ceiling near the corner",
      location_description: "Upper left", confidence_band: "MEDIUM", evidence_quality: "USABLE",
    }],
  },
  ...over,
});

beforeAll(async () => {
  const { data: users } = await admin.auth.admin.listUsers();
  const ua = users?.users?.[0]?.id, ub = users?.users?.[1]?.id;
  if (!ua || !ub) throw new Error("needs two auth users");
  userA = ua;

  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 9 Remote Road`, address_line1: `${MARKER} 9 Remote Road`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: ua,
  });
  const t1 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const t2 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  occA = await ins("property_occupancies", { property_id: propertyId, user_id: ua, tenancy_id: t1,
    status: "ACTIVE", can_manage: true, starts_on: day(30), occupancy_source: "SELF_CREATED" });
  occB = await ins("property_occupancies", { property_id: propertyId, user_id: ub, tenancy_id: t2,
    status: "ACTIVE", can_manage: false, starts_on: day(30), occupancy_source: "INVITATION" });

  const keys = ["freeze", "replay", "conflict", "token", "reaper", "shared", "killswitch", "replaycount"];
  const propRooms: Record<string, string> = {};
  for (const k of keys) {
    propRooms[k] = await ins("property_rooms", {
      property_id: propertyId, room_type: "kitchen", display_name: `Room ${k}`, scope: "SHARED" });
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
  partB = await ins("inspection_participants", { inspection_id: inspectionId, property_id: propertyId,
    property_occupancy_id: occB, role: "CONTRIBUTOR", status: "ACTIVE" });

  const mk = async (part: string, occ: string) => {
    const att = await ins("capture_gate_attempts", { property_id: propertyId, inspection_id: inspectionId,
      inspection_participant_id: part, property_occupancy_id: occ, result: "PROXIMITY_PASSED",
      reported_accuracy_metres: 10, calculated_distance_metres: 12.5, effective_radius_metres: 110,
      algorithm_version: 1 });
    return ins("capture_sessions", { property_id: propertyId, inspection_id: inspectionId,
      inspection_participant_id: part, property_occupancy_id: occ, gate_attempt_id: att,
      status: "ACTIVE", started_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 36e5).toISOString() });
  };
  sessA = await mk(partA, occA);
  sessB = await mk(partB, occB);

  const { data: irs } = await admin.from("inspection_rooms")
    .select("id, property_room_id").eq("inspection_id", inspectionId);
  for (const k of keys) {
    rooms[k] = { ir: irs!.find((r) => r.property_room_id === propRooms[k])!.id, propRoom: propRooms[k] };
  }
  await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" })
    .in("id", Object.values(rooms).map((r) => r.ir));
}, 300_000);

afterAll(async () => {
  if (!propertyId) return;
  const { data: runs } = await db.from("property_ai_runs").select("id").eq("property_id", propertyId);
  const runIds = (runs ?? []).map((r: { id: string }) => r.id);
  if (runIds.length) {
    const { data: obs } = await db.from("property_ai_observations").select("id").in("ai_run_id", runIds);
    const obsIds = (obs ?? []).map((o: { id: string }) => o.id);
    if (obsIds.length) await db.from("property_ai_observation_media").delete().in("observation_id", obsIds);
    await db.from("property_ai_observations").delete().in("ai_run_id", runIds);
    await db.from("property_ai_run_media").delete().in("ai_run_id", runIds);
  }
  await db.from("property_findings").delete().eq("property_id", propertyId);
  await db.from("property_ai_runs").delete().eq("property_id", propertyId);
  await admin.from("property_media").delete().eq("property_id", propertyId);
  await admin.from("capture_sessions").delete().eq("property_id", propertyId);
  await admin.from("capture_gate_attempts").delete().eq("property_id", propertyId);
  await admin.from("inspection_rooms").delete().eq("inspection_id", inspectionId);
  await admin.from("inspection_participants").delete().eq("inspection_id", inspectionId);
  await admin.from("property_inspections").delete().eq("property_id", propertyId);
  await admin.from("property_rooms").delete().eq("property_id", propertyId);
  await admin.from("property_occupancies").delete().eq("property_id", propertyId);
  await admin.from("tenancies").delete().eq("property_id", propertyId);
  await admin.from("properties").delete().like("normalized_address", `${MARKER}%`);
  if (uploaded.length) await admin.storage.from(PROPERTY_EVIDENCE_BUCKET).remove(uploaded);
}, 300_000);

describe("remote AI execution", () => {
  // ── §43 THE ONE THAT MATTERS MOST ──
  it("§43 freezes m1 at dispatch — a photo added mid-run cannot move it", async () => {
    const original = await photo("freeze", "f04-water-stain-like.jpg", "freeze-1");
    const runId = await newRun("freeze");

    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok, `claim failed: ${claim.ok ? "" : claim.code}`).toBe(true);
    if (!claim.ok) return;
    expect(claim.request.media).toHaveLength(1);
    expect(claim.request.media[0].ref).toBe("m1");

    // A newer photo lands while the model is "thinking". `server_received_at
    // DESC` means a rebuilt context would now put THIS at m1.
    const newer = await photo("freeze", "f05-mould-like.jpg", "freeze-2");
    expect(newer).not.toBe(original);

    const { data: frozen } = await db.from("property_ai_run_media")
      .select("media_ref, media_id").eq("ai_run_id", runId);
    expect(frozen).toHaveLength(1);
    expect(frozen[0].media_ref).toBe("m1");
    // Still the ORIGINAL selection, not the newcomer.
    expect(frozen[0].media_id).toBe(original);

    // And the committed observation cites the photo the model actually saw.
    const res = await completeAiRunFromCallback(claim.request.callbackToken, callbackBody(runId));
    expect(res.ok, JSON.stringify(res)).toBe(true);
    const { data: links } = await db.from("property_ai_observation_media")
      .select("media_id, observation_id");
    const { data: obs } = await db.from("property_ai_observations").select("id").eq("ai_run_id", runId);
    const mine = links.filter((l: { observation_id: string }) =>
      obs.some((o: { id: string }) => o.id === l.observation_id));
    expect(mine).toHaveLength(1);
    expect(mine[0].media_id).toBe(original);
  }, 300_000);

  it("the kill switch stops an ALREADY-QUEUED run, and stops it harmlessly", async () => {
    // The gap this pins: `isPropertyAiEnabled()` was read at run CREATION, at
    // beta visibility and on the room read — never on the dispatch path. So
    // turning the feature off stopped the door and not the conveyor: runs
    // already QUEUED were still claimed, still sent to Gemini, still billed,
    // and their callbacks still committed observations, with the feature
    // nominally off. "Kill switch" has to mean the spend stops.
    await photo("killswitch", "f04-water-stain-like.jpg", "killswitch-1");
    const runId = await newRun("killswitch");

    process.env.PROPERTY_AI_ENABLED = "false";
    try {
      const refused = await claimAiRunForDispatch(runId);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(refused.code).toBe("PROVIDER_UNAVAILABLE");

      // HARMLESSLY is the other half. A refusal that burned an attempt or set
      // `dispatched_at` would leave the run for the reaper to fail as UNKNOWN —
      // turning a deliberate pause into a lost run.
      const { data: run } = await db.from("property_ai_runs")
        .select("status, attempt_count, dispatched_at, callback_token_hash, started_at")
        .eq("id", runId).single();
      expect(run.status).toBe("QUEUED");
      expect(run.dispatched_at).toBeNull();
      expect(run.callback_token_hash).toBeNull();
      expect(run.attempt_count).toBe(0);

      // Nothing was frozen either — the freeze belongs to the winner of a claim.
      const { count } = await db.from("property_ai_run_media")
        .select("media_id", { count: "exact", head: true }).eq("ai_run_id", runId);
      expect(count ?? 0).toBe(0);
    } finally {
      process.env.PROPERTY_AI_ENABLED = "true";
    }

    // And switching back on resumes the SAME run rather than resurrecting a
    // half-dead one — which is the whole reason to refuse before the claim.
    const resumed = await claimAiRunForDispatch(runId);
    expect(resumed.ok, resumed.ok ? "" : resumed.code).toBe(true);
  }, 300_000);

  it("§9 claim is atomic — a second dispatcher loses cleanly", async () => {
    await photo("token", "f04-water-stain-like.jpg", "token-1");
    const runId = await newRun("token");
    const [a, b] = await Promise.all([
      claimAiRunForDispatch(runId), claimAiRunForDispatch(runId),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  }, 300_000);

  it("§7 stores only the token HASH, never the token", async () => {
    await photo("replay", "f04-water-stain-like.jpg", "replay-1");
    const runId = await newRun("replay");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;

    const { data: run } = await db.from("property_ai_runs")
      .select("callback_token_hash, callback_expires_at, dispatched_at, status").eq("id", runId).single();
    expect(run.status).toBe("RUNNING");
    expect(run.dispatched_at).toBeTruthy();
    expect(run.callback_token_hash).toBe(sha256Hex(claim.request.callbackToken));
    expect(run.callback_token_hash).not.toBe(claim.request.callbackToken);
    // TTL is bounded, not open-ended.
    const ttl = (new Date(run.callback_expires_at).getTime() - Date.now()) / 1000;
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(AI_CALLBACK_TTL_SECONDS + 5);

    // ── §25 replay is idempotent ──
    const first = await completeAiRunFromCallback(claim.request.callbackToken, callbackBody(runId));
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.replayed).toBe(false);

    const second = await completeAiRunFromCallback(claim.request.callbackToken, callbackBody(runId));
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.replayed).toBe(true);

    const { count } = await db.from("property_ai_observations")
      .select("id", { count: "exact", head: true }).eq("ai_run_id", runId);
    expect(count).toBe(1); // no duplicate
  }, 300_000);

  it("§26 a CONFLICTING callback after success is rejected and changes nothing", async () => {
    await photo("conflict", "f04-water-stain-like.jpg", "conflict-1");
    const runId = await newRun("conflict");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;

    await completeAiRunFromCallback(claim.request.callbackToken, callbackBody(runId));
    const { data: before } = await db.from("property_ai_observations")
      .select("description_ai").eq("ai_run_id", runId);

    const conflicting = callbackBody(runId, {
      response: {
        observations: [
          { candidate_ref: "c1", source_media_refs: ["m1"], category: "MOULD_LIKE_MARKING",
            description: "Something entirely different from the committed result",
            location_description: null, confidence_band: "HIGH", evidence_quality: "CLEAR" },
          { candidate_ref: "c2", source_media_refs: ["m1"], category: "FLOOR_DAMAGE",
            description: "A second observation that was never committed",
            location_description: null, confidence_band: "LOW", evidence_quality: "LIMITED" },
        ],
      },
    });
    const res = await completeAiRunFromCallback(claim.request.callbackToken, conflicting);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);

    const { data: after } = await db.from("property_ai_observations")
      .select("description_ai").eq("ai_run_id", runId);
    expect(after).toEqual(before);
  }, 300_000);

  it("a SAME-COUNT replay carrying a different result is a conflict, not a no-op", async () => {
    // THE BUG THIS PINS: replay detection compared observation COUNT. One
    // observation in, one observation back, therefore "identical" — so a
    // completely different claim about somebody's home returned 200
    // `replayed: true` and committed truth was reported as agreeing with it.
    await photo("replaycount", "f04-water-stain-like.jpg", "replaycount-1");
    const runId = await newRun("replaycount");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;

    const first = await completeAiRunFromCallback(claim.request.callbackToken, callbackBody(runId));
    expect(first.ok).toBe(true);

    // 1. The genuine delivery retry — byte-identical. Must stay harmless.
    const identical = await completeAiRunFromCallback(claim.request.callbackToken, callbackBody(runId));
    expect(identical.ok, identical.ok ? "" : identical.reason).toBe(true);
    if (identical.ok) expect(identical.replayed).toBe(true);

    // 2..5. One observation each time — the same count as what is committed —
    // differing in exactly one field that a renter would recognise as the
    // answer. Every one of these passed the old check.
    const variants: Array<[string, Record<string, unknown>]> = [
      ["changed description", { description: "A completely different mark, in a different place" }],
      ["changed category", { category: "MOULD_LIKE_MARKING" }],
      ["changed location", { location_description: "Lower right" }],
      ["changed evidence quality", { evidence_quality: "LIMITED" }],
    ];
    for (const [label, over] of variants) {
      const body = callbackBody(runId, {
        response: {
          observations: [{
            candidate_ref: "c1", source_media_refs: ["m1"],
            category: "WATER_STAIN_LIKE",
            description: "A brown mark on the ceiling near the corner",
            location_description: "Upper left", confidence_band: "MEDIUM", evidence_quality: "USABLE",
            ...over,
          }],
        },
      });
      const res = await completeAiRunFromCallback(claim.request.callbackToken, body);
      expect(res.ok, `${label} should conflict`).toBe(false);
      if (!res.ok) expect(res.status, label).toBe(409);
    }

    // 6. A FAILURE report against a committed success is also a conflict.
    const failed = await completeAiRunFromCallback(
      claim.request.callbackToken,
      callbackBody(runId, { outcome: "FAILED", errorCode: "UNKNOWN", response: undefined }),
    );
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.status).toBe(409);

    // Nothing above changed what was committed.
    const { data: committed } = await db.from("property_ai_observations")
      .select("description_ai, category, location_description, evidence_quality")
      .eq("ai_run_id", runId);
    expect(committed).toHaveLength(1);
    expect(committed[0].description_ai).toBe("A brown mark on the ceiling near the corner");
    expect(committed[0].category).toBe("WATER_STAIN_LIKE");
    const { data: stillSucceeded } = await db.from("property_ai_runs")
      .select("status").eq("id", runId).single();
    expect(stillSucceeded.status).toBe("SUCCEEDED");
  }, 300_000);

  it("§27 §28 §29 §30 rejects wrong, expired, cross-run and unknown-run tokens", async () => {
    await photo("shared", "f04-water-stain-like.jpg", "shared-1");
    const runA = await newRun("shared");
    const claimA = await claimAiRunForDispatch(runA);
    expect(claimA.ok).toBe(true);
    if (!claimA.ok) return;

    // wrong token
    const wrong = await completeAiRunFromCallback("not-the-token", callbackBody(runA));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.status).toBe(401);

    // unknown run — SAME answer as a wrong token, so this is not an oracle
    const unknown = await completeAiRunFromCallback(
      claimA.request.callbackToken, callbackBody(randomUUID()));
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.status).toBe(401);

    // cross-run: a valid token for a DIFFERENT run
    await photo("reaper", "f04-water-stain-like.jpg", "reaper-1");
    const runB = await newRun("reaper");
    const claimB = await claimAiRunForDispatch(runB);
    expect(claimB.ok).toBe(true);
    if (!claimB.ok) return;
    const cross = await completeAiRunFromCallback(claimA.request.callbackToken, callbackBody(runB));
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.status).toBe(401);

    // The 0037 guard REFUSES to move a live callback expiry: a second writer
    // must not be able to extend (or shorten) a token that is already in flight.
    // Proven here rather than assumed, because it is also why the expiry case
    // below has to be built a different way.
    const { error: freezeErr } = await db.from("property_ai_runs")
      .update({ callback_expires_at: new Date(Date.now() + 864e5).toISOString() }).eq("id", runA);
    expect(freezeErr, "expected the in-flight credential freeze to fire").toBeTruthy();

    // §28 expired — constructed legitimately. The freeze only applies to
    // RUNNING -> RUNNING, so a QUEUED -> RUNNING transition may set an expiry
    // that has already passed, which is exactly the state a stalled worker
    // returning late would meet.
    const runExp = await newRun("shared");
    const expToken = "expired-token-0123456789012345678901234567890123";
    const { error: expErr } = await db.from("property_ai_runs").update({
      status: "RUNNING",
      started_at: new Date().toISOString(),
      dispatched_at: new Date().toISOString(),
      callback_token_hash: sha256Hex(expToken),
      callback_expires_at: new Date(Date.now() - 1000).toISOString(),
    }).eq("id", runExp);
    expect(expErr).toBeNull();
    const expired = await completeAiRunFromCallback(expToken, callbackBody(runExp));
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.reason).toBe("expired");

    // nothing committed by any of the above
    const { count } = await db.from("property_ai_observations")
      .select("id", { count: "exact", head: true }).in("ai_run_id", [runA, runB, runExp]);
    expect(count).toBe(0);
  }, 300_000);

  it("§19 refuses a SUCCEEDED outcome whose finishReason contradicts it", async () => {
    const runId = await newRun("shared");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const res = await completeAiRunFromCallback(
      claim.request.callbackToken, callbackBody(runId, { finishReason: "MAX_TOKENS" }));
    expect(res.ok).toBe(false);
    const { data: run } = await db.from("property_ai_runs")
      .select("status, error_code").eq("id", runId).single();
    expect(run.status).toBe("FAILED");
    const { count } = await db.from("property_ai_observations")
      .select("id", { count: "exact", head: true }).eq("ai_run_id", runId);
    expect(count).toBe(0);
  }, 300_000);

  it("§27 rejects the whole result when a ref was never frozen", async () => {
    const runId = await newRun("shared");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const res = await completeAiRunFromCallback(claim.request.callbackToken,
      callbackBody(runId, {
        response: { observations: [{
          candidate_ref: "c1", source_media_refs: ["m9"], category: "WATER_STAIN_LIKE",
          description: "Cites evidence this run never sent", location_description: null,
          confidence_band: "LOW", evidence_quality: "LIMITED" }] },
      }));
    expect(res.ok).toBe(false);
    const { count } = await db.from("property_ai_observations")
      .select("id", { count: "exact", head: true }).eq("ai_run_id", runId);
    expect(count).toBe(0);
  }, 300_000);

  // ── §31/§36 lost callback and the reaper ──
  it("§36 reaper: dispatched + stale = UNKNOWN, never a second Gemini call", async () => {
    const runId = await newRun("shared");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;

    // Pretend the callback never arrived and time passed.
    await db.from("property_ai_runs")
      .update({ started_at: new Date(Date.now() - 3600_000).toISOString() }).eq("id", runId);

    const result = await reapStaleAiRuns(60);
    expect(result.failedUnknown).toBeGreaterThanOrEqual(1);

    const { data: run } = await db.from("property_ai_runs")
      .select("status, error_code, error_class, dispatched_at").eq("id", runId).single();
    expect(run.status).toBe("FAILED");
    expect(run.error_code).toBe("UNKNOWN");
    // DETERMINISTIC is the whole point: nothing re-runs it, so the model is
    // never asked the same question twice on our money.
    expect(run.error_class).toBe("DETERMINISTIC");
    expect(run.dispatched_at).toBeTruthy();
  }, 300_000);

  it("§36 reaper: claimed but never dispatched is safely requeued", async () => {
    const runId = await newRun("shared");
    // RUNNING with NO dispatched_at — the request never left.
    await db.from("property_ai_runs")
      .update({ status: "RUNNING", started_at: new Date(Date.now() - 3600_000).toISOString() })
      .eq("id", runId);

    const result = await reapStaleAiRuns(60);
    expect(result.requeued).toBeGreaterThanOrEqual(1);
    const { data: run } = await db.from("property_ai_runs").select("status").eq("id", runId).single();
    expect(run.status).toBe("QUEUED");
  }, 300_000);

  it("§12 the worker request carries no identifier and no address", async () => {
    const runId = await newRun("shared");
    const claim = await claimAiRunForDispatch(runId);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const serialized = JSON.stringify({ ...claim.request, callbackToken: "REDACTED", media:
      claim.request.media.map((m) => ({ ...m, downloadUrl: "REDACTED" })) });
    expect(serialized).not.toContain(propertyId);
    expect(serialized).not.toContain(occA);
    expect(serialized).not.toContain(partA);
    expect(serialized).not.toContain(inspectionId);
    expect(serialized).not.toMatch(/Remote Road|LS61AA/);
    // Only the room type and opaque refs survive.
    expect(claim.request.roomType).toBe("kitchen");
    expect(claim.request.media.every((m) => /^m[1-9][0-9]?$/.test(m.ref))).toBe(true);
  }, 300_000);
});
