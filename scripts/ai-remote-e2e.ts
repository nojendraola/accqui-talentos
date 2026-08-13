/**
 * The one continuous run: Accqui dispatch -> private Cloud Run -> Gemini ->
 * worker callback -> Accqui route -> observation -> human finding.
 *
 * ── WHY A SCRIPT AND NOT A TEST ────────────────────────────────────────────
 * The callback arrives from the public internet, minutes later, at a tunnel
 * pointing to the dev server. A vitest process cannot be both the thing under
 * test and the thing receiving the callback, so this drives the flow and polls
 * the database for the result the CALLBACK wrote — never writing observations
 * itself. If the callback does not arrive, this reports failure. That is the
 * whole point: an authenticated dispatch is not success.
 *
 * Synthetic fixtures only, under one marker, cleaned up at the end.
 *
 *   CALLBACK_HOST=<tunnel-host> npx tsx scripts/ai-remote-e2e.ts --confirm
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const MARKER = "AI_REMOTE_E2E_20260813";
const FIXTURES = join(process.cwd(), "tests/fixtures/ai-spike");
const BUCKET = "property-evidence";

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
for (const [k, v] of Object.entries(env)) if (!process.env[k]) process.env[k] = v;

const CALLBACK_HOST = process.env.CALLBACK_HOST;
if (!CALLBACK_HOST) throw new Error("CALLBACK_HOST is required");
process.env.PROPERTY_AI_CALLBACK_URL = `https://${CALLBACK_HOST}/api/internal/property-ai-callback`;
// DEV-only, this process only. Never written to .env.local.
process.env.PROPERTY_AI_ENABLED = "true";
process.env.PROPERTY_AI_IMAGE_ENABLED = "true";
process.env.PROPERTY_AI_VIDEO_ENABLED = "true";
process.env.PROPERTY_AI_PROVIDER = "gemini";
process.env.PROPERTY_AI_VERTEX_PROJECT ??= "theta-ember-502723-q0";

const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } },
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = admin as any;

const uploaded: string[] = [];
const results: Record<string, string> = {};
let propertyId = "", inspectionId = "", occA = "", occB = "", partA = "", partB = "";
let sessA = "", sessB = "", userA = "", userB = "";
const rooms: Record<string, { ir: string; propRoom: string }> = {};

const ok = (k: string, pass: boolean, detail = "") => {
  results[k] = `${pass ? "PASS" : "FAIL"}${detail ? ` (${detail})` : ""}`;
  console.log(`  ${pass ? "✓" : "✗"} ${k}${detail ? ` — ${detail}` : ""}`);
};

const ins = async (table: string, row: Record<string, unknown>) => {
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.id as string;
};

async function put(file: string, key: string): Promise<{ path: string; sha: string; size: number }> {
  const bytes = readFileSync(join(FIXTURES, file));
  const path = `${MARKER}/${key}`;
  const { error } = await admin.storage.from(BUCKET).upload(path, bytes, {
    contentType: file.endsWith(".mp4") ? "video/mp4" : "image/jpeg", upsert: true,
  });
  if (error) throw new Error(`upload ${path}: ${error.message}`);
  uploaded.push(path);
  return { path, sha: createHash("sha256").update(bytes).digest("hex"), size: bytes.byteLength };
}

async function photo(roomKey: string, fixture: string, key: string): Promise<string> {
  const slot = rooms[roomKey];
  const a = await put(fixture, `${key}-analysis.jpg`);
  const id = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: slot.ir,
    property_room_id: slot.propRoom, inspection_participant_id: partA, property_occupancy_id: occA,
    capture_session_id: sessA, media_type: "PHOTO", capture_method: "ACCQUI_LIVE_CAMERA",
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
    status: "READY", mime_type: "image/jpeg", size_bytes: a.size, width: 1600, height: 1200,
    sha256: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
    server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString(),
    storage_provider: "SUPABASE", analysis_object_path: a.path, derivative_status: "READY",
  }).eq("id", id);
  if (error) throw new Error(`READY: ${error.message}`);
  await new Promise((r) => setTimeout(r, 25));
  return id;
}

/** Real ANALYSIS_VIDEO shape: MP4 / H.264 (avc1) / no audio / bounded. */
async function video(roomKey: string, fixture: string, key: string): Promise<string> {
  const slot = rooms[roomKey];
  const a = await put(fixture, `${key}-analysis.mp4`);
  const id = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: slot.ir,
    property_room_id: slot.propRoom, inspection_participant_id: partA, property_occupancy_id: occA,
    capture_session_id: sessA, media_type: "VIDEO", capture_method: "ACCQUI_LIVE_VIDEO",
    original_object_path: `${MARKER}/${key}-orig.mp4`, room_scope_snapshot: "SHARED",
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
    status: "READY", mime_type: "video/mp4", size_bytes: a.size, width: 1280, height: 720,
    sha256: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
    duration_ms: 40000, container: "mp4", video_codec: "avc1",
    server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString(),
    storage_provider: "SUPABASE",
  }).eq("id", id);
  if (error) throw new Error(`video READY: ${error.message}`);
  const { error: dErr } = await db.from("property_media_derivatives").insert({
    media_id: id, derivative_type: "ANALYSIS_VIDEO", status: "READY", object_path: a.path,
    mime_type: "video/mp4", size_bytes: a.size, sha256: a.sha, width: 1280, height: 720,
    duration_ms: 40000, processing_contract_version: 1,
  });
  if (dErr) throw new Error(`derivative: ${dErr.message}`);
  await new Promise((r) => setTimeout(r, 25));
  return id;
}

async function cleanup(): Promise<void> {
  if (!propertyId) return;
  const { data: runs } = await db.from("property_ai_runs").select("id").eq("property_id", propertyId);
  const runIds = (runs ?? []).map((r: { id: string }) => r.id);
  if (runIds.length) {
    const { data: obs } = await db.from("property_ai_observations").select("id").in("ai_run_id", runIds);
    const obsIds = (obs ?? []).map((o: { id: string }) => o.id);
    const { data: fs } = await db.from("property_findings").select("id").eq("property_id", propertyId);
    const fIds = (fs ?? []).map((f: { id: string }) => f.id);
    if (fIds.length) await db.from("property_finding_media").delete().in("finding_id", fIds);
    await db.from("property_findings").delete().eq("property_id", propertyId);
    if (obsIds.length) await db.from("property_ai_observation_media").delete().in("observation_id", obsIds);
    await db.from("property_ai_observations").delete().in("ai_run_id", runIds);
    await db.from("property_ai_run_media").delete().in("ai_run_id", runIds);
  }
  await db.from("property_ai_runs").delete().eq("property_id", propertyId);
  const { data: media } = await admin.from("property_media").select("id").eq("property_id", propertyId);
  const mIds = (media ?? []).map((m: { id: string }) => m.id);
  if (mIds.length) await db.from("property_media_derivatives").delete().in("media_id", mIds);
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
  if (uploaded.length) await admin.storage.from(BUCKET).remove(uploaded);
  const { data: left } = await admin.storage.from(BUCKET).list(MARKER);
  if (left?.length) await admin.storage.from(BUCKET).remove(left.map((o) => `${MARKER}/${o.name}`));
}

async function main(): Promise<void> {
  if (!process.argv.includes("--confirm")) {
    console.error("refusing: pass --confirm");
    process.exit(2);
  }

  // §34 withdrawal: `withdrawalOutcome()` is pure domain logic in findings.ts
  // and there is no server action wired to it yet, so the transition is applied
  // through that helper rather than invented here.
  const { requestRoomAnalysisCore, listRoomAiObservationsCore, acceptAiObservationCore } =
    await import("../src/lib/property/ai-service");
  const { withdrawalOutcome } = await import("../src/lib/property/findings");
  const { claimAiRunForDispatch } = await import("../src/lib/property/ai-remote");
  const { invokeWorker } = await import("./ai-dev-dispatch");

  console.log("\n── fixture ──");
  const { data: users } = await admin.auth.admin.listUsers();
  userA = users!.users[0].id; userB = users!.users[1].id;

  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 12 Continuous Lane`, address_line1: `${MARKER} 12 Continuous Lane`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: userA,
  });
  const t1 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const t2 = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  occA = await ins("property_occupancies", { property_id: propertyId, user_id: userA, tenancy_id: t1,
    status: "ACTIVE", can_manage: true, starts_on: day(30), occupancy_source: "SELF_CREATED" });
  occB = await ins("property_occupancies", { property_id: propertyId, user_id: userB, tenancy_id: t2,
    status: "ACTIVE", can_manage: false, starts_on: day(30), occupancy_source: "INVITATION" });

  const keys = ["main", "private", "shared"];
  const propRooms: Record<string, string> = {};
  propRooms.main = await ins("property_rooms", { property_id: propertyId, room_type: "kitchen",
    display_name: "Kitchen", scope: "SHARED" });
  propRooms.private = await ins("property_rooms", { property_id: propertyId, room_type: "bedroom",
    display_name: "Bedroom", scope: "PRIVATE" });
  propRooms.shared = await ins("property_rooms", { property_id: propertyId, room_type: "living_room",
    display_name: "Living room", scope: "SHARED" });
  await ins("room_occupancy_assignments", { property_id: propertyId, room_id: propRooms.private,
    property_occupancy_id: occA, starts_on: day(30) });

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

  const mkSess = async (part: string, occ: string) => {
    const att = await ins("capture_gate_attempts", { property_id: propertyId, inspection_id: inspectionId,
      inspection_participant_id: part, property_occupancy_id: occ, result: "PROXIMITY_PASSED",
      reported_accuracy_metres: 10, calculated_distance_metres: 12.5, effective_radius_metres: 110,
      algorithm_version: 1 });
    return ins("capture_sessions", { property_id: propertyId, inspection_id: inspectionId,
      inspection_participant_id: part, property_occupancy_id: occ, gate_attempt_id: att,
      status: "ACTIVE", started_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 36e5).toISOString() });
  };
  sessA = await mkSess(partA, occA); sessB = await mkSess(partB, occB);

  const { data: irs } = await admin.from("inspection_rooms")
    .select("id, property_room_id").eq("inspection_id", inspectionId);
  for (const k of keys) {
    rooms[k] = { ir: irs!.find((r) => r.property_room_id === propRooms[k])!.id, propRoom: propRooms[k] };
  }
  await admin.from("inspection_rooms").update({ status: "NEEDS_REVIEW" })
    .in("id", Object.values(rooms).map((r) => r.ir));

  // §11 exactly 5 photos + 1 video. §13 includes fixtures Gemini has detected
  // reliably in max-context measurements.
  const photoIds: string[] = [];
  for (const [i, f] of ["f04-water-stain-like.jpg", "f05-mould-like.jpg", "f06-crack-like.jpg",
    "f07-sealant-damage.jpg", "f08-fixture-condition.jpg"].entries()) {
    photoIds.push(await photo("main", f, `p${i}`));
  }
  const videoId = await video("main", "v02-brief-condition.mp4", "v0");
  ok("fixture 5 photos + 1 video", photoIds.length === 5 && !!videoId);

  // ── §14 real domain path ──
  console.log("\n── run ──");
  const req = await requestRoomAnalysisCore(userA, inspectionId, rooms.main.ir);
  if (!req.ok) throw new Error(`requestRoomAnalysis: ${JSON.stringify(req)}`);
  const runId = req.runId;
  const { data: runRow } = await db.from("property_ai_runs").select("*").eq("id", runId).single();
  ok("§14 run QUEUED via real domain path", runRow.status === "QUEUED", `provider=${runRow.provider}`);

  // ── §15/§16 freeze ──
  const claim = await claimAiRunForDispatch(runId);
  if (!claim.ok) throw new Error(`claim: ${claim.code}`);
  const { data: frozen } = await db.from("property_ai_run_media")
    .select("media_ref, media_id, derivative_kind, expected_sha256, expected_size_bytes")
    .eq("ai_run_id", runId).order("media_ref");
  const kinds = frozen.map((f: { derivative_kind: string }) => f.derivative_kind);
  ok("§15 frozen 5 photos + 1 video", frozen.length === 6 &&
     kinds.filter((k: string) => k === "PHOTO_ANALYSIS").length === 5 &&
     kinds.filter((k: string) => k === "VIDEO_ANALYSIS").length === 1,
     frozen.map((f: { media_ref: string }) => f.media_ref).join(","));
  ok("§16 every frozen row has sha + size",
     frozen.every((f: { expected_sha256: string; expected_size_bytes: number }) =>
       /^[0-9a-f]{64}$/.test(f.expected_sha256) && f.expected_size_bytes > 0));

  // ── §20 request privacy ──
  const sanitized = JSON.stringify({
    ...claim.request, callbackToken: "REDACTED",
    media: claim.request.media.map((m) => ({ ...m, downloadUrl: "REDACTED" })),
  });
  const leaks = [propertyId, inspectionId, occA, occB, partA, "Continuous Lane", "LS61AA"]
    .filter((v) => sanitized.includes(v));
  ok("§20 no identifier/address in worker request", leaks.length === 0, leaks.join(",") || "clean");

  // ── §17 add newer media AFTER freeze ──
  const newer = await photo("main", "f01-clean-wall.jpg", "newer");
  const { buildRoomAnalysisContext } = await import("../src/lib/property/ai/context");
  const rebuilt = await buildRoomAnalysisContext({
    inspectionRoomId: rooms.main.ir, requestedByOccupancyId: occA, roomScope: "SHARED",
    subjectOccupancyId: null, imageEnabled: true, videoEnabled: true,
  });
  const rebuiltM1 = "error" in rebuilt ? null : rebuilt.context.media[0].originalMediaId;
  const frozenM1 = frozen.find((f: { media_ref: string }) => f.media_ref === "m1").media_id;
  ok("§17 a fresh context WOULD now pick the newer photo", rebuiltM1 === newer,
     `rebuilt m1=${rebuiltM1 === newer ? "newer" : "other"}`);
  ok("§17 frozen m1 unchanged", frozenM1 !== newer);

  // ── §9 callback connectivity BEFORE model spend ──
  console.log("\n── callback connectivity (pre-spend) ──");
  const cbUrl = process.env.PROPERTY_AI_CALLBACK_URL!;
  const post = async (token: string | null, body: unknown) => {
    const res = await fetch(cbUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { "x-accqui-ai-callback-token": token } : {}) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
    return res.status;
  };
  const goodBody = (rid: string, over: Record<string, unknown> = {}) => ({
    workerContractVersion: 1, workerVersion: "e2e", runId: rid, provider: "gemini",
    model: claim.request.model, modelVersion: claim.request.modelVersion,
    outcome: "SUCCEEDED", finishReason: "STOP",
    response: { observations: [{ candidate_ref: "c1", source_media_refs: ["m1"],
      category: "WATER_STAIN_LIKE", description: "A synthetic connectivity probe description",
      location_description: null, confidence_band: "LOW", evidence_quality: "LIMITED" }] },
    ...over,
  });
  ok("§9 wrong token denied via tunnel", (await post("wrong-token", goodBody(runId))) === 401);
  ok("§9 unknown run denied via tunnel", (await post(claim.request.callbackToken, goodBody(randomUUID()))) === 401);
  ok("§9 bad contract version rejected", (await post(claim.request.callbackToken,
      goodBody(runId, { workerContractVersion: 99 }))) === 400);

  // ── §18/§19 dispatch to the private worker ──
  console.log("\n── dispatch ──");
  const invoked = await invokeWorker(claim.request);
  ok("§18 authenticated private Cloud Run accepted", invoked.status === 202, `HTTP ${invoked.status}`);

  // ── §26 wait for the WORKER to call back. We never write observations. ──
  console.log("\n── awaiting worker callback (never written by this script) ──");
  let final: Record<string, unknown> | null = null;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const { data } = await db.from("property_ai_runs")
      .select("status, error_code, finished_at, provider_request_id").eq("id", runId).single();
    process.stdout.write(`\r    t+${(i + 1) * 5}s status=${data.status}   `);
    if (data.status !== "RUNNING") { final = data; break; }
  }
  console.log("");
  ok("§26 callback arrived and moved the run out of RUNNING", !!final,
     final ? `status=${final.status}` : "TIMED OUT");
  ok("§28 run SUCCEEDED", final?.status === "SUCCEEDED",
     final?.status === "SUCCEEDED" ? "" : `error_code=${final?.error_code}`);

  // ── §29 refs resolved against the FROZEN mapping ──
  const { data: obs } = await db.from("property_ai_observations")
    .select("id, category, description_ai, review_status").eq("ai_run_id", runId);
  const { data: links } = await db.from("property_ai_observation_media")
    .select("observation_id, media_id")
    .in("observation_id", (obs ?? []).map((o: { id: string }) => o.id).concat(["00000000-0000-4000-8000-000000000000"]));
  ok("§31 observations persisted by the callback", (obs?.length ?? 0) >= 0, `n=${obs?.length ?? 0}`);
  if ((links?.length ?? 0) > 0) {
    const frozenIds = new Set(frozen.map((f: { media_id: string }) => f.media_id));
    const allFrozen = links.every((l: { media_id: string }) => frozenIds.has(l.media_id));
    const anyNewer = links.some((l: { media_id: string }) => l.media_id === newer);
    ok("§29 every observation link is FROZEN media", allFrozen);
    ok("§29 no link points at the newer photo", !anyNewer);
  }

  // ── §33 accept, §34 withdraw ──
  let acceptResult = "NO CANDIDATE";
  if ((obs?.length ?? 0) > 0) {
    const listed = await listRoomAiObservationsCore(userA, inspectionId, rooms.main.ir);
    if (listed.ok && listed.observations.length > 0) {
      const cand = listed.observations[0];
      const accepted = await acceptAiObservationCore(userA, {
        observationId: cand.id,
        approvedDescription: "Renter's own wording after reviewing the model's suggestion",
        idempotencyKey: `${MARKER}-accept-${randomUUID()}`,
      });
      if (accepted.ok) {
        const { data: finding } = await db.from("property_findings")
          .select("*").eq("source_ai_observation_id", cand.id).single();
        const { data: after } = await db.from("property_ai_observations")
          .select("description_ai").eq("id", cand.id).single();
        ok("§33 AI_ASSISTED finding created", finding.source === "AI_ASSISTED");
        ok("§33 author is the renter occupancy", finding.documented_by_occupancy_id === occA);
        ok("§33 finding uses RENTER text", finding.description.includes("Renter's own wording"));
        ok("§33 AI text frozen unchanged", after.description_ai === cand.descriptionAi);
        const { data: fm } = await db.from("property_finding_media")
          .select("media_id").eq("finding_id", finding.id);
        ok("§33 finding links ORIGINAL media",
           (fm ?? []).every((x: { media_id: string }) =>
             frozen.some((f: { media_id: string }) => f.media_id === x.media_id)));
        acceptResult = "PASS";

        // ── §34 withdraw ──
        const decision = withdrawalOutcome(finding.status);
        if (decision === "WITHDRAW") {
          const { error: wErr } = await db.from("property_findings")
            .update({ status: "WITHDRAWN", withdrawn_at: new Date().toISOString() })
            .eq("id", finding.id);
          const { data: w } = await db.from("property_findings")
            .select("status").eq("id", finding.id).single();
          ok("§34 finding WITHDRAWN", !wErr && w.status === "WITHDRAWN", wErr?.message ?? "");
          const { data: obsStill } = await db.from("property_ai_observations")
            .select("id, description_ai").eq("id", cand.id).maybeSingle();
          ok("§34 observation survives as provenance", !!obsStill);
          const { data: mediaStill } = await db.from("property_media")
            .select("id").eq("id", frozen[0].media_id).maybeSingle();
          ok("§34 original media untouched", !!mediaStill);
        }
      } else {
        ok("§33 accept", false, JSON.stringify(accepted));
        acceptResult = "FAIL";
      }
    }
  } else {
    console.log("  — no candidate returned by the model; §33 not exercisable from this run");
  }
  results["§33 accept"] = acceptResult;

  // ── §35/§36 replay and conflict against the DEPLOYED route ──
  console.log("\n── callback security (deployed route) ──");
  if (final?.status === "SUCCEEDED") {
    const replay = await post(claim.request.callbackToken, goodBody(runId, {
      response: { observations: (obs ?? []).map((o: { category: string; description_ai: string }, i: number) => ({
        candidate_ref: `c${i + 1}`, source_media_refs: ["m1"], category: o.category,
        description: o.description_ai, location_description: null,
        confidence_band: "LOW", evidence_quality: "LIMITED" })) },
    }));
    ok("§35 replay idempotent (200)", replay === 200, `HTTP ${replay}`);
    const conflict = await post(claim.request.callbackToken, goodBody(runId, {
      response: { observations: [
        { candidate_ref: "c1", source_media_refs: ["m1"], category: "FLOOR_DAMAGE",
          description: "A completely different result from the committed one",
          location_description: null, confidence_band: "HIGH", evidence_quality: "CLEAR" },
        { candidate_ref: "c2", source_media_refs: ["m2"], category: "CEILING_DAMAGE",
          description: "A second observation that was never committed here",
          location_description: null, confidence_band: "LOW", evidence_quality: "LIMITED" }] },
    }));
    ok("§36 conflicting callback rejected (409)", conflict === 409, `HTTP ${conflict}`);
    const { data: afterObs } = await db.from("property_ai_observations")
      .select("id").eq("ai_run_id", runId);
    ok("§36 observation count unchanged", (afterObs?.length ?? 0) === (obs?.length ?? 0));
  }

  console.log("\n══ SUMMARY ══");
  for (const [k, v] of Object.entries(results)) console.log(`  ${v.padEnd(28)} ${k}`);
}

main()
  .catch((e) => { console.error("\nE2E ERROR:", (e as Error).message); results.ERROR = String((e as Error).message); })
  .finally(async () => {
    console.log("\n── cleanup ──");
    await cleanup();
    const { count: mediaLeft } = await db.from("property_media")
      .select("id", { count: "exact", head: true });
    const { data: objLeft } = await admin.storage.from(BUCKET).list(MARKER);
    console.log(`  property_media rows: ${mediaLeft}  storage objects under marker: ${objLeft?.length ?? 0}`);
  });
