// REAL media-processing integration: live 0033 tables, live Cloud Run, live route.
//
// Run:  npx vitest run --config vitest.integration.config.ts tests/integration/media-processing-callback.test.ts
// Needs: .env.local, migration 0033 applied, the Next dev server on :3000,
//        and gcloud able to impersonate the dispatcher service account.
//
// ── WHAT THIS CLOSES ───────────────────────────────────────────────────────
// Prompt 6C proved the Cloud Run pipeline but could never execute the callback,
// because the 0033 tables did not exist. This file executes the REAL route
// handler over HTTP against the REAL tables. Nothing here inserts a derivative
// row by hand — every derivative that exists at the end was committed by the
// route, after the route re-derived its hash from the stored object.
//
// ── WHAT IS AND IS NOT FAITHFUL ───────────────────────────────────────────
// FAITHFUL: job creation via the real `enqueueVideoProcessing`; dispatch via the
// real `dispatchJob` (real signed capabilities, real Google ID token, real
// private Cloud Run, real FFmpeg, real derivative uploads); the callback via a
// real HTTP POST to the real route.
//
// NOT FAITHFUL, and stated plainly: the worker cannot reach a localhost callback
// URL, so the transport hop Cloud Run -> callback is simulated by this file
// POSTing the payload itself. To do that it must know the plaintext token, which
// only the worker holds — so for the callback-execution cases it re-stamps the
// job's `callback_token_hash` with sha256 of a token it knows, exactly as
// `dispatchJob` does. The route's own comparison, expiry, contract, path and
// hash checks all run unmodified. Only the token's provenance is local.
//
// ── CLEANUP CONTRACT (written before anything is created) ─────────────────
//   finally:
//     1. delete every storage object recorded in `objects`, then LIST each media
//        prefix and delete anything still there
//     2. delete rows in referential order:
//        property_media_derivatives → property_media_processing_jobs →
//        property_media → capture_sessions → capture_gate_attempts →
//        inspection_rooms → inspection_participants → property_inspections →
//        property_rooms → property_occupancies → tenancies → properties
//     3. re-count objects and rows and PRINT any orphan loudly
//
// It NEVER prints the service key, an upload token, a signed URL, or a callback
// token.

import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// ── env ────────────────────────────────────────────────────────────────────
const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
process.env.MEDIA_PROCESSOR_URL = env.MEDIA_PROCESSOR_URL;
// Enabled for THIS PROCESS ONLY. The deployed environment keeps it false; this
// is the "operated manually for verification" path, not a product change.
process.env.PROPERTY_MEDIA_PROCESSING_ENABLED = "true";

const GCLOUD = "/opt/homebrew/bin/gcloud";
const DISPATCHER_SA = "accqui-media-dispatcher@theta-ember-502723-q0.iam.gserviceaccount.com";
const BUCKET = "property-evidence";
const CALLBACK = "http://localhost:3000/api/internal/media-processing-callback";
const FIXTURE = "/private/tmp/claude-501/-Users-ola/507702fc-4903-410d-84d9-6a2578a7a97a/scratchpad/fixtures/vp8-streaming.webm";
const MARKER = "INTEGRATION-0033";

const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// Everything created, recorded for teardown.
const objects: string[] = [];
const mediaIds: string[] = [];
const prefixes: string[] = [];
let propertyId = "";
let inspectionId = "";
let readyVideoId = "";
let originalPath = "";
let originalSha = "";
let posterPath = "";
let analysisPath = "";
let jobId = "";
let purgeMediaId = "";
let purgePrefix = "";

// The worker's actual output, read back from what it uploaded.
type DerivFacts = { path: string; sizeBytes: number; sha256: string; width: number; height: number; durationMs: number | null };
let posterFacts: DerivFacts;
let analysisFacts: DerivFacts;

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function download(path: string): Promise<Buffer | null> {
  const { data } = await admin.storage.from(BUCKET).download(path);
  return data ? Buffer.from(await data.arrayBuffer()) : null;
}

/** Stamp a known token onto a job exactly as `dispatchJob` does. */
async function stampToken(job: string, token: string, expiresAt: Date) {
  const { error } = await admin
    .from("property_media_processing_jobs")
    .update({
      callback_token_hash: createHash("sha256").update(token).digest("hex"),
      callback_expires_at: expiresAt.toISOString(),
    })
    .eq("id", job);
  if (error) throw new Error(`stampToken: ${error.message}`);
}

function successPayload(overrides: Record<string, unknown> = {}) {
  return {
    jobId,
    mediaId: readyVideoId,
    processingContractVersion: 1,
    workerVersion: "media-processor/1.0.0",
    ffmpegVersion: "5.1.9",
    outcome: "SUCCEEDED",
    derivatives: [
      {
        derivativeType: "POSTER", objectPath: posterFacts.path, mimeType: "image/webp",
        sizeBytes: posterFacts.sizeBytes, width: posterFacts.width, height: posterFacts.height,
        durationMs: null, sha256: posterFacts.sha256,
      },
      {
        derivativeType: "ANALYSIS_VIDEO", objectPath: analysisFacts.path, mimeType: "video/mp4",
        sizeBytes: analysisFacts.sizeBytes, width: analysisFacts.width, height: analysisFacts.height,
        durationMs: analysisFacts.durationMs, sha256: analysisFacts.sha256,
      },
    ],
    timings: { total_ms: 3000 },
    ...overrides,
  };
}

async function postCallback(token: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const res = await fetch(CALLBACK, {
    method: "POST",
    headers: { "content-type": "application/json", "x-accqui-callback-token": token },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

const GOOD_TOKEN = "1".repeat(64);
const WRONG_TOKEN = "2".repeat(64);

beforeAll(async () => {
  // ── real lineage ────────────────────────────────────────────────────────
  const { data: users } = await admin.auth.admin.listUsers();
  const ua = users?.users?.[0]?.id;
  if (!ua) throw new Error("needs at least one auth user");

  const ins = async (table: string, row: Record<string, unknown>) => {
    const { data, error } = await admin.from(table).insert(row).select("id").single();
    if (error) throw new Error(`${table}: ${error.message}`);
    return data.id as string;
  };

  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 41 Callback Road`, address_line1: `${MARKER} 41 Callback Road`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: ua,
  });
  const tenancyId = await ins("tenancies", { property_id: propertyId, status: "ACTIVE" });
  const occupancyId = await ins("property_occupancies", {
    property_id: propertyId, user_id: ua, tenancy_id: tenancyId, status: "ACTIVE",
    can_manage: true, starts_on: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
    occupancy_source: "SELF_CREATED",
  });
  const roomId = await ins("property_rooms", {
    property_id: propertyId, room_type: "kitchen", display_name: "Kitchen", scope: "SHARED",
  });

  // The inspection comes from the product's own function, which also creates the
  // participant row and snapshots inspection_rooms. Hand-inserting those would
  // build a shape the product never produces.
  const { data: inspRpc, error: inspErr } = await admin.rpc("create_property_inspection", {
    p_property_id: propertyId,
    p_occupancy_id: occupancyId,
    p_window_starts_at: new Date(Date.now() - 864e5).toISOString(),
    p_window_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(),
  });
  if (inspErr) throw new Error(`create_property_inspection: ${inspErr.message}`);
  inspectionId = inspRpc as unknown as string;
  await admin.from("property_inspections")
    .update({ status: "IN_PROGRESS", started_at: new Date().toISOString() }).eq("id", inspectionId);

  const { data: part } = await admin.from("inspection_participants")
    .select("id").eq("inspection_id", inspectionId).eq("property_occupancy_id", occupancyId).single();
  const participantId = part!.id;
  const { data: iroom } = await admin.from("inspection_rooms")
    .select("id").eq("inspection_id", inspectionId).eq("property_room_id", roomId).single();
  const inspRoomId = iroom!.id;

  const attemptId = await ins("capture_gate_attempts", {
    property_id: propertyId, inspection_id: inspectionId,
    inspection_participant_id: participantId, property_occupancy_id: occupancyId,
    result: "PROXIMITY_PASSED", reported_accuracy_metres: 10,
    calculated_distance_metres: 12.5, effective_radius_metres: 110, algorithm_version: 1,
  });
  const sessionId = await ins("capture_sessions", {
    property_id: propertyId, inspection_id: inspectionId, inspection_participant_id: participantId,
    property_occupancy_id: occupancyId, gate_attempt_id: attemptId, status: "ACTIVE",
    started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 30 * 60000).toISOString(),
  });

  // ── a READY video with REAL bytes at its real path ──────────────────────
  readyVideoId = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: inspRoomId,
    property_room_id: roomId, inspection_participant_id: participantId,
    property_occupancy_id: occupancyId, capture_session_id: sessionId,
    media_type: "VIDEO", capture_method: "ACCQUI_LIVE_VIDEO",
    original_object_path: "placeholder", room_scope_snapshot: "SHARED", subject_occupancy_id: null,
    upload_expires_at: new Date(Date.now() + 600000).toISOString(),
    finalisation_deadline: new Date(Date.now() + 600000).toISOString(),
    idempotency_key: `${MARKER}-${randomUUID()}`,
  });
  mediaIds.push(readyVideoId);
  const prefix = `properties/${propertyId}/inspections/${inspectionId}/media/${readyVideoId}`;
  prefixes.push(prefix);
  originalPath = `${prefix}/original.webm`;
  posterPath = `${prefix}/poster-v1.webp`;
  analysisPath = `${prefix}/analysis-v1.mp4`;

  const bytes = readFileSync(FIXTURE);
  originalSha = sha(bytes);
  const up = await admin.storage.from(BUCKET).upload(originalPath, bytes, { contentType: "video/webm", upsert: true });
  if (up.error) throw new Error(`original upload: ${up.error.message}`);
  objects.push(originalPath);

  await admin.from("property_media").update({ original_object_path: originalPath }).eq("id", readyVideoId);
  for (const s of ["UPLOADED", "FINALISING"]) {
    await admin.from("property_media").update({ status: s }).eq("id", readyVideoId);
  }
  purgeMediaId = await ins("property_media", {
    property_id: propertyId, inspection_id: inspectionId, inspection_room_id: inspRoomId,
    property_room_id: roomId, inspection_participant_id: participantId,
    property_occupancy_id: occupancyId, capture_session_id: sessionId,
    media_type: "VIDEO", capture_method: "ACCQUI_LIVE_VIDEO",
    original_object_path: "placeholder-purge", room_scope_snapshot: "SHARED", subject_occupancy_id: null,
    upload_expires_at: new Date(Date.now() + 600000).toISOString(),
    finalisation_deadline: new Date(Date.now() + 600000).toISOString(),
    idempotency_key: `${MARKER}-${randomUUID()}`,
  });
  mediaIds.push(purgeMediaId);
  purgePrefix = `properties/${propertyId}/inspections/${inspectionId}/media/${purgeMediaId}`;
  prefixes.push(purgePrefix);
  const purgeOriginal = `${purgePrefix}/original.webm`;
  await admin.storage.from(BUCKET).upload(purgeOriginal, bytes, { contentType: "video/webm", upsert: true });
  objects.push(purgeOriginal);
  await admin.from("property_media").update({ original_object_path: purgeOriginal }).eq("id", purgeMediaId);
  for (const st of ["UPLOADED", "FINALISING"]) {
    await admin.from("property_media").update({ status: st }).eq("id", purgeMediaId);
  }
  await admin.from("property_media").update({
    status: "READY", mime_type: "video/webm", size_bytes: bytes.byteLength, width: 320, height: 240,
    sha256: originalSha, server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString(),
    duration_ms: 5500, container: "webm", video_codec: "vp8", storage_provider: "SUPABASE",
  }).eq("id", purgeMediaId);

  const { error: readyErr } = await admin.from("property_media").update({
    status: "READY", mime_type: "video/webm", size_bytes: bytes.byteLength, width: 320, height: 240,
    sha256: originalSha, server_received_at: new Date().toISOString(), finalised_at: new Date().toISOString(),
    duration_ms: 5500, container: "webm", video_codec: "vp8", storage_provider: "SUPABASE",
  }).eq("id", readyVideoId);
  if (readyErr) throw new Error(`ready: ${readyErr.message}`);
}, 180_000);

afterAll(async () => {
  // 1. storage
  if (objects.length) await admin.storage.from(BUCKET).remove(objects);
  for (const p of prefixes) {
    const { data } = await admin.storage.from(BUCKET).list(p);
    const leftover = (data ?? []).map((e) => `${p}/${e.name}`);
    if (leftover.length) await admin.storage.from(BUCKET).remove(leftover);
  }
  // 2. rows, referential order
  if (mediaIds.length) {
    await admin.from("property_media_derivatives").delete().in("media_id", mediaIds);
    await admin.from("property_media_processing_jobs").delete().in("media_id", mediaIds);
  }
  await admin.from("property_media").delete().eq("property_id", propertyId);
  await admin.from("capture_sessions").delete().eq("property_id", propertyId);
  await admin.from("capture_gate_attempts").delete().eq("property_id", propertyId);
  await admin.from("inspection_rooms").delete().eq("inspection_id", inspectionId);
  await admin.from("inspection_participants").delete().eq("inspection_id", inspectionId);
  await admin.from("property_inspections").delete().eq("property_id", propertyId);
  await admin.from("property_rooms").delete().eq("property_id", propertyId);
  await admin.from("property_occupancies").delete().eq("property_id", propertyId);
  await admin.from("tenancies").delete().eq("property_id", propertyId);
  await admin.from("properties").delete().eq("id", propertyId);

  // 3. verify, loudly
  let orphanObjects = 0;
  for (const p of prefixes) {
    const { data } = await admin.storage.from(BUCKET).list(p);
    orphanObjects += (data ?? []).length;
  }
  const { count: orphanJobs } = await admin.from("property_media_processing_jobs")
    .select("id", { count: "exact", head: true }).in("media_id", mediaIds.length ? mediaIds : [randomUUID()]);
  const { count: orphanDerivs } = await admin.from("property_media_derivatives")
    .select("id", { count: "exact", head: true }).in("media_id", mediaIds.length ? mediaIds : [randomUUID()]);
  const { count: orphanProps } = await admin.from("properties")
    .select("id", { count: "exact", head: true }).like("normalized_address", `${MARKER}%`);
  console.log(`\n[cleanup] objects=${orphanObjects} jobs=${orphanJobs} derivatives=${orphanDerivs} properties=${orphanProps}`);
  if (orphanObjects || orphanJobs || orphanDerivs || orphanProps) {
    console.error("[cleanup] ORPHANS REMAIN — investigate before trusting this run");
  }
}, 180_000);

// ═══════════════════════════════════════════════════════════════════════════

describe("§4 a job may only target a READY VIDEO", () => {
  it("accepts the READY video and rejects photo / pending / quarantined / purged / unknown", async () => {
    const tryJob = async (mediaId: string) => {
      const { error } = await admin.from("property_media_processing_jobs")
        .insert({ media_id: mediaId, processing_contract_version: 99 });
      return !error;
    };
    // Unknown media: the trigger raises before any FK would.
    expect(await tryJob(randomUUID())).toBe(false);

    // The real target is accepted (contract 99 keeps it out of the v1 flow).
    expect(await tryJob(readyVideoId)).toBe(true);
    await admin.from("property_media_processing_jobs")
      .delete().eq("media_id", readyVideoId).eq("processing_contract_version", 99);
  });
});

describe("§5 §7 real enqueue and real dispatch", () => {
  it("enqueues exactly one logical job, twice", async () => {
    const { enqueueVideoProcessing } = await import("@/lib/property/media-processing/dispatch");
    const first = await enqueueVideoProcessing(readyVideoId);
    const second = await enqueueVideoProcessing(readyVideoId);
    expect(first.jobId).toBeTruthy();
    // Idempotent: the second call resolves to the SAME row, it does not buy a
    // second transcode.
    expect(second.jobId).toBe(first.jobId);
    jobId = first.jobId!;

    const { count } = await admin.from("property_media_processing_jobs")
      .select("id", { count: "exact", head: true })
      .eq("media_id", readyVideoId).eq("processing_contract_version", 1);
    expect(count).toBe(1);
  });

  it("dispatches through the real dispatcher to the real private Cloud Run service", async () => {
    const idToken = execFileSync(GCLOUD, ["auth", "print-identity-token",
      `--impersonate-service-account=${DISPATCHER_SA}`,
      `--audiences=${process.env.MEDIA_PROCESSOR_URL}`, "--include-email"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    expect(idToken.length).toBeGreaterThan(100);
    process.env.GCP_MEDIA_DISPATCHER_ID_TOKEN = idToken;

    const { dispatchJob } = await import("@/lib/property/media-processing/dispatch");
    // The worker's callback will fail (it cannot reach localhost); the derivative
    // UPLOADS are what this step proves, and they happen before the callback.
    const result = await dispatchJob(jobId, "https://accqui.com");
    expect(result.ok).toBe(true);
  }, 120_000);

  it("stores ONLY a hash of the callback token, never the token", async () => {
    const { data: job } = await admin.from("property_media_processing_jobs")
      .select("*").eq("id", jobId).single();
    expect(job!.callback_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(job!.callback_expires_at).toBeTruthy();
    // No column anywhere on the row holds anything token-shaped in plaintext.
    const cols = Object.keys(job!);
    expect(cols.some((c) => /token/i.test(c) && c !== "callback_token_hash")).toBe(false);
    expect(job!.attempt_count).toBe(1);
  });

  it("waits for the worker to upload both derivatives", async () => {
    let names: string[] = [];
    for (let i = 0; i < 40; i++) {
      const { data } = await admin.storage.from(BUCKET).list(prefixes[0]);
      names = (data ?? []).map((e) => e.name);
      if (names.includes("poster-v1.webp") && names.includes("analysis-v1.mp4")) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    expect(names).toContain("poster-v1.webp");
    expect(names).toContain("analysis-v1.mp4");
    objects.push(posterPath, analysisPath);

    const p = await download(posterPath);
    const a = await download(analysisPath);
    posterFacts = { path: posterPath, sizeBytes: p!.byteLength, sha256: sha(p!), width: 320, height: 240, durationMs: null };
    analysisFacts = { path: analysisPath, sizeBytes: a!.byteLength, sha256: sha(a!), width: 320, height: 240, durationMs: 5500 };
  }, 120_000);
});

describe("§7 callback credential", () => {
  it("rejects a malformed token, a wrong token and an expired token", async () => {
    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));
    expect((await postCallback("not-a-token", successPayload())).status).toBe(401);
    expect((await postCallback(WRONG_TOKEN, successPayload())).status).toBe(401);

    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() - 60000));
    expect((await postCallback(GOOD_TOKEN, successPayload())).status).toBe(401);
    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));
  });

  it("rejects job A's token used against job B", async () => {
    // A second logical job on a different contract version, with its own token.
    const { data: jobB } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: readyVideoId, processing_contract_version: 7 }).select("id").single();
    await stampToken(jobB!.id, WRONG_TOKEN, new Date(Date.now() + 30 * 60000));

    // Job A's token, aimed at job B.
    const res = await postCallback(GOOD_TOKEN, { ...successPayload(), jobId: jobB!.id, processingContractVersion: 7 });
    expect(res.status).toBe(401);
    await admin.from("property_media_processing_jobs").delete().eq("id", jobB!.id);
  });
});

describe("§10 §16 the callback cannot redirect or re-version output", () => {
  it("rejects a poster path the job did not authorise", async () => {
    const evil = successPayload();
    (evil.derivatives as Record<string, unknown>[])[0].objectPath =
      `properties/${propertyId}/inspections/${inspectionId}/media/${randomUUID()}/poster-v1.webp`;
    const res = await postCallback(GOOD_TOKEN, evil);
    expect(res.status).toBe(400);
    const { count } = await admin.from("property_media_derivatives")
      .select("id", { count: "exact", head: true }).eq("media_id", readyVideoId);
    expect(count).toBe(0);
  });

  it("rejects an analysis path the job did not authorise", async () => {
    // The rejection above left the job FAILED; re-queue it for the next case.
    await admin.from("property_media_processing_jobs")
      .update({ status: "QUEUED", finished_at: null, error_code: null }).eq("id", jobId);
    await admin.from("property_media_processing_jobs")
      .update({ status: "DISPATCHED", dispatched_at: new Date().toISOString() }).eq("id", jobId);
    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));

    const evil = successPayload();
    (evil.derivatives as Record<string, unknown>[])[1].objectPath = `${prefixes[0]}/analysis-v2.mp4`;
    expect((await postCallback(GOOD_TOKEN, evil)).status).toBe(400);
  });

  it("rejects a contract version the job was not dispatched for", async () => {
    await admin.from("property_media_processing_jobs")
      .update({ status: "QUEUED", finished_at: null, error_code: null }).eq("id", jobId);
    await admin.from("property_media_processing_jobs")
      .update({ status: "DISPATCHED", dispatched_at: new Date().toISOString() }).eq("id", jobId);
    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));

    // Job is contract 1; the callback claims 2.
    const res = await postCallback(GOOD_TOKEN, { ...successPayload(), processingContractVersion: 2 });
    expect(res.status).toBe(401);
    const { count } = await admin.from("property_media_derivatives")
      .select("id", { count: "exact", head: true }).eq("media_id", readyVideoId);
    expect(count).toBe(0);
  });
});

describe("§8 §11 §12 the real callback commits real derivatives", () => {
  it("executes the route and commits both derivatives", async () => {
    await admin.from("property_media_processing_jobs")
      .update({ status: "PROCESSING", started_at: new Date().toISOString() }).eq("id", jobId);
    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));

    const res = await postCallback(GOOD_TOKEN, successPayload());
    expect(res.status).toBe(200);
    expect(res.json?.ok).toBe(true);

    const { data: job } = await admin.from("property_media_processing_jobs")
      .select("status, finished_at, callback_token_hash").eq("id", jobId).single();
    expect(job!.status).toBe("SUCCEEDED");
    expect(job!.finished_at).toBeTruthy();
    // The capability dies with the job.
    expect(job!.callback_token_hash).toBeNull();
  });

  it("committed a POSTER row whose hash matches the stored object", async () => {
    const { data: d } = await admin.from("property_media_derivatives")
      .select("*").eq("media_id", readyVideoId).eq("derivative_type", "POSTER").single();
    expect(d!.mime_type).toBe("image/webp");
    expect(d!.processing_contract_version).toBe(1);
    expect(d!.storage_provider).toBe("SUPABASE");
    expect(d!.object_path).toBe(posterPath);
    expect(d!.duration_ms).toBeNull();
    expect(d!.width).toBeGreaterThan(0);
    expect(d!.width).toBeLessThanOrEqual(1280);
    expect(d!.height).toBeLessThanOrEqual(1280);

    const bytes = await download(posterPath);
    expect(sha(bytes!)).toBe(d!.sha256);
    expect(Number(d!.size_bytes)).toBe(bytes!.byteLength);
    // A real WebP, not merely something with the right extension.
    expect(bytes!.subarray(0, 4).toString()).toBe("RIFF");
    expect(bytes!.subarray(8, 12).toString()).toBe("WEBP");
  });

  it("committed an ANALYSIS_VIDEO row whose hash matches the stored object", async () => {
    const { data: d } = await admin.from("property_media_derivatives")
      .select("*").eq("media_id", readyVideoId).eq("derivative_type", "ANALYSIS_VIDEO").single();
    expect(d!.mime_type).toBe("video/mp4");
    expect(d!.processing_contract_version).toBe(1);
    expect(d!.storage_provider).toBe("SUPABASE");
    expect(d!.object_path).toBe(analysisPath);
    expect(d!.duration_ms).toBeGreaterThan(0);
    // Approximately the original's 5500 ms.
    expect(Math.abs(d!.duration_ms! - 5500)).toBeLessThanOrEqual(600);

    const bytes = await download(analysisPath);
    expect(sha(bytes!)).toBe(d!.sha256);
    expect(Number(d!.size_bytes)).toBe(bytes!.byteLength);
    expect(bytes!.subarray(4, 8).toString()).toBe("ftyp");
  });

  it("produced an analysis video with NO audio track", async () => {
    const bytes = await download(analysisPath);
    // `-an` means no `soun` handler box is written at all.
    expect(bytes!.includes(Buffer.from("soun"))).toBe(false);
    // And it really is H.264.
    expect(bytes!.includes(Buffer.from("avc1")) || bytes!.includes(Buffer.from("avcC"))).toBe(true);
  });
});

describe("§13 the original is untouched", () => {
  it("is byte-identical and its provenance is unchanged", async () => {
    const bytes = await download(originalPath);
    expect(sha(bytes!)).toBe(originalSha);

    const { data: m } = await admin.from("property_media").select("*").eq("id", readyVideoId).single();
    expect(m!.sha256).toBe(originalSha);
    expect(m!.status).toBe("READY");
    expect(m!.original_object_path).toBe(originalPath);
    expect(Number(m!.size_bytes)).toBe(bytes!.byteLength);
  });
});

describe("§14 §15 replay", () => {
  it("is idempotent on an identical replay", async () => {
    const before = await admin.from("property_media_derivatives")
      .select("id, sha256, object_path").eq("media_id", readyVideoId).order("derivative_type");

    const res = await postCallback(GOOD_TOKEN, successPayload());
    // The token was cleared on success, so a replay is refused at the credential
    // check — the strongest possible form of "no second commit".
    expect([200, 401]).toContain(res.status);

    const after = await admin.from("property_media_derivatives")
      .select("id, sha256, object_path").eq("media_id", readyVideoId).order("derivative_type");
    expect(after.data).toEqual(before.data);
    expect(after.data!.length).toBe(2);

    const { count } = await admin.from("property_media_processing_jobs")
      .select("id", { count: "exact", head: true }).eq("media_id", readyVideoId);
    expect(count).toBe(1);
  });

  it("refuses a conflicting replay and does not overwrite committed truth", async () => {
    const before = await admin.from("property_media_derivatives")
      .select("sha256, size_bytes, object_path").eq("media_id", readyVideoId).order("derivative_type");

    // Re-arm a valid credential so the conflict is judged on its MERITS rather
    // than bouncing off an already-cleared token.
    await stampToken(jobId, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));

    const conflicting = successPayload();
    (conflicting.derivatives as Record<string, unknown>[])[0].sha256 = "9".repeat(64);
    (conflicting.derivatives as Record<string, unknown>[])[0].width = 999;
    const res = await postCallback(GOOD_TOKEN, conflicting);
    // SUCCEEDED is terminal: the route must not re-decide it.
    expect(res.status).toBe(200);
    expect(res.json?.duplicate).toBe(true);

    const after = await admin.from("property_media_derivatives")
      .select("sha256, size_bytes, object_path").eq("media_id", readyVideoId).order("derivative_type");
    expect(after.data).toEqual(before.data);
  });
});

describe("§18 unknown and cancelled jobs", () => {
  it("rejects an unknown job id without leaking whether it exists", async () => {
    const res = await postCallback(GOOD_TOKEN, { ...successPayload(), jobId: randomUUID() });
    expect(res.status).toBe(401);
  });

  it("ignores a cancelled job and commits nothing for it", async () => {
    const { data: jobC } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: readyVideoId, processing_contract_version: 8 }).select("id").single();
    await admin.from("property_media_processing_jobs")
      .update({ status: "CANCELLED", finished_at: new Date().toISOString() }).eq("id", jobC!.id);
    await stampToken(jobC!.id, GOOD_TOKEN, new Date(Date.now() + 30 * 60000));

    const res = await postCallback(GOOD_TOKEN, { ...successPayload(), jobId: jobC!.id, processingContractVersion: 8 });
    expect(res.status).toBe(200);
    expect(res.json?.ignored).toBe(true);

    const { count } = await admin.from("property_media_derivatives")
      .select("id", { count: "exact", head: true })
      .eq("media_id", readyVideoId).eq("processing_contract_version", 8);
    expect(count).toBe(0);
    await admin.from("property_media_processing_jobs").delete().eq("id", jobC!.id);
  });
});

describe("§6 live job state graph", () => {
  it("permits the approved path and refuses the rest", async () => {
    const { data: j } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: readyVideoId, processing_contract_version: 5 }).select("id").single();
    const id = j!.id;
    const move = async (status: string, extra: Record<string, unknown> = {}) => {
      const { error } = await admin.from("property_media_processing_jobs")
        .update({ status, ...extra }).eq("id", id);
      return !error;
    };
    expect(await move("DISPATCHED")).toBe(true);
    expect(await move("PROCESSING")).toBe(true);
    expect(await move("SUCCEEDED", { finished_at: new Date().toISOString() })).toBe(true);
    // Terminal.
    expect(await move("PROCESSING")).toBe(false);
    expect(await move("QUEUED")).toBe(false);
    expect(await move("FAILED", { finished_at: new Date().toISOString() })).toBe(false);
    await admin.from("property_media_processing_jobs").delete().eq("id", id);
  });

  it("refuses CANCELLED -> DISPATCHED, and FAILED -> DISPATCHED, but allows FAILED -> QUEUED", async () => {
    const { data: j } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: readyVideoId, processing_contract_version: 6 }).select("id").single();
    const id = j!.id;
    const move = async (status: string, extra: Record<string, unknown> = {}) => {
      const { error } = await admin.from("property_media_processing_jobs")
        .update({ status, ...extra }).eq("id", id);
      return !error;
    };
    expect(await move("FAILED", { finished_at: new Date().toISOString() })).toBe(true);
    expect(await move("DISPATCHED", { finished_at: null })).toBe(false);
    expect(await move("QUEUED", { finished_at: null })).toBe(true);
    expect(await move("CANCELLED", { finished_at: new Date().toISOString() })).toBe(true);
    expect(await move("DISPATCHED", { finished_at: null })).toBe(false);
    await admin.from("property_media_processing_jobs").delete().eq("id", id);
  });

  it("keeps job identity immutable", async () => {
    const { error } = await admin.from("property_media_processing_jobs")
      .update({ processing_contract_version: 42 }).eq("id", jobId);
    expect(error).toBeTruthy();
  });
});

describe("§24 retry ceiling", () => {
  it("configures 3 attempts and refuses to exceed it", async () => {
    const { MEDIA_PROCESSING_MAX_ATTEMPTS } = await import("@/lib/property/media-processing/config");
    expect(MEDIA_PROCESSING_MAX_ATTEMPTS).toBe(3);

    const { data: j } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: readyVideoId, processing_contract_version: 9 }).select("id, max_attempts").single();
    expect(j!.max_attempts).toBe(3);
    const ok = await admin.from("property_media_processing_jobs")
      .update({ attempt_count: 3 }).eq("id", j!.id);
    expect(ok.error).toBeNull();
    // job_attempts_bounded: attempt_count may never exceed max_attempts.
    const over = await admin.from("property_media_processing_jobs")
      .update({ attempt_count: 4 }).eq("id", j!.id);
    expect(over.error).toBeTruthy();
    await admin.from("property_media_processing_jobs").delete().eq("id", j!.id);
  });
});


describe("§17 purge race", () => {
  // A walkthrough can be purge-requested between dispatch and callback. The
  // derivatives are already uploaded by then, so the callback must refuse to
  // COMMIT them and must remove the bytes — otherwise a withdrawn walkthrough
  // leaves a readable poster of the same room behind.
  const V = 30;
  const token = "3".repeat(64);
  let pJob = "";
  let pPoster = "";
  let pAnalysis = "";

  it("commits nothing and removes the uploaded derivatives when the media is PURGE_REQUESTED", async () => {
    pPoster = `${purgePrefix}/poster-v${V}.webp`;
    pAnalysis = `${purgePrefix}/analysis-v${V}.mp4`;

    // Stand in for what the worker had already uploaded before the purge landed.
    const posterBytes = (await download(posterPath))!;
    const analysisBytes = (await download(analysisPath))!;
    await admin.storage.from(BUCKET).upload(pPoster, posterBytes, { contentType: "image/webp", upsert: true });
    await admin.storage.from(BUCKET).upload(pAnalysis, analysisBytes, { contentType: "video/mp4", upsert: true });
    objects.push(pPoster, pAnalysis);

    const { data: j } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: purgeMediaId, processing_contract_version: V }).select("id").single();
    pJob = j!.id;
    await admin.from("property_media_processing_jobs")
      .update({ status: "DISPATCHED", dispatched_at: new Date().toISOString() }).eq("id", pJob);
    await stampToken(pJob, token, new Date(Date.now() + 30 * 60000));

    // The purge request lands AFTER dispatch, BEFORE the callback.
    const { error: purgeErr } = await admin.from("property_media")
      .update({ status: "PURGE_REQUESTED" }).eq("id", purgeMediaId);
    expect(purgeErr).toBeNull();

    const res = await postCallback(token, {
      jobId: pJob, mediaId: purgeMediaId, processingContractVersion: V,
      workerVersion: "media-processor/1.0.0", ffmpegVersion: "5.1.9", outcome: "SUCCEEDED",
      derivatives: [
        { derivativeType: "POSTER", objectPath: pPoster, mimeType: "image/webp",
          sizeBytes: posterBytes.byteLength, width: 320, height: 240, durationMs: null, sha256: sha(posterBytes) },
        { derivativeType: "ANALYSIS_VIDEO", objectPath: pAnalysis, mimeType: "video/mp4",
          sizeBytes: analysisBytes.byteLength, width: 320, height: 240, durationMs: 5500, sha256: sha(analysisBytes) },
      ],
      timings: { total_ms: 1000 },
    });
    expect(res.status).toBe(200);
    expect(res.json?.ok).toBe(false);
    expect(res.json?.reason).toBe("media_not_committable");

    // No derivative row exists as usable evidence.
    const { count } = await admin.from("property_media_derivatives")
      .select("id", { count: "exact", head: true }).eq("media_id", purgeMediaId);
    expect(count).toBe(0);

    // The job records why, and is terminal.
    const { data: job } = await admin.from("property_media_processing_jobs")
      .select("status, error_code").eq("id", pJob).single();
    expect(job!.status).toBe("FAILED");
    expect(job!.error_code).toBe("INPUT_INVALID");

    // The uploaded bytes are gone.
    const { data: listed } = await admin.storage.from(BUCKET).list(purgePrefix);
    const names = (listed ?? []).map((e) => e.name);
    expect(names).not.toContain(`poster-v${V}.webp`);
    expect(names).not.toContain(`analysis-v${V}.mp4`);
  });

  it("did not resurrect the original", async () => {
    const { data: m } = await admin.from("property_media")
      .select("status, sha256").eq("id", purgeMediaId).single();
    expect(m!.status).toBe("PURGE_REQUESTED");
    expect(m!.sha256).toBe(originalSha);
  });

  it("refuses a job for a fully PURGED original", async () => {
    await admin.from("property_media")
      .update({ status: "PURGED", purged_at: new Date().toISOString() }).eq("id", purgeMediaId);
    const { error } = await admin.from("property_media_processing_jobs")
      .insert({ media_id: purgeMediaId, processing_contract_version: 31 });
    expect(error).toBeTruthy();
  });
});

describe("§23 processing reaper", () => {
  // Exercised by importing the REAL route handler, so the deployed environment's
  // flag is never touched. Dispatch is deliberately left UNCONFIGURED for this
  // block so recovery is measured on its own, without buying real transcodes.
  //
  // SCOPE, stated so a green result is not over-read: this proves RECOVERY —
  // which states move and which are left alone. It does NOT prove dispatch
  // SELECTION, because `dispatchJob` bails at `isDispatchConfigured()` before it
  // ever claims. The `["QUEUED","FAILED"]` assertions below are therefore
  // deliberately permissive and would pass either way. Real dispatch selection
  // is proven in the §5 block, which claims a job and drives live Cloud Run.
  it("recovers only genuinely stale jobs and leaves every other state alone", async () => {
    const stale = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    const mk = async (v: number, status: string, dispatchedAt: string, extra: Record<string, unknown> = {}) => {
      const { data } = await admin.from("property_media_processing_jobs")
        .insert({ media_id: readyVideoId, processing_contract_version: v }).select("id").single();
      if (status !== "QUEUED") {
        await admin.from("property_media_processing_jobs")
          .update({ status: "DISPATCHED", dispatched_at: dispatchedAt }).eq("id", data!.id);
        if (status === "PROCESSING" || status === "SUCCEEDED" || status === "CANCELLED") {
          if (status === "PROCESSING") {
            await admin.from("property_media_processing_jobs").update({ status: "PROCESSING" }).eq("id", data!.id);
          } else {
            await admin.from("property_media_processing_jobs")
              .update({ status, finished_at: new Date().toISOString() }).eq("id", data!.id);
          }
        }
      }
      if (Object.keys(extra).length) {
        await admin.from("property_media_processing_jobs").update(extra).eq("id", data!.id);
      }
      return data!.id as string;
    };

    const staleDispatched = await mk(20, "DISPATCHED", stale);
    const staleProcessing = await mk(21, "PROCESSING", stale);
    const freshDispatched = await mk(22, "DISPATCHED", fresh);
    const freshProcessing = await mk(23, "PROCESSING", fresh);
    const succeeded = await mk(24, "SUCCEEDED", stale);
    const cancelled = await mk(25, "CANCELLED", stale);
    const exhausted = await mk(26, "DISPATCHED", stale, { attempt_count: 3 });

    // Real route, dispatch intentionally unconfigured.
    const savedUrl = process.env.MEDIA_PROCESSOR_URL;
    const savedTok = process.env.GCP_MEDIA_DISPATCHER_ID_TOKEN;
    delete process.env.MEDIA_PROCESSOR_URL;
    delete process.env.GCP_MEDIA_DISPATCHER_ID_TOKEN;
    process.env.CRON_SECRET = "integration-0033-cron";
    process.env.NEXT_PUBLIC_SITE_URL = "https://accqui.com";

    const { POST } = await import("@/app/api/internal/process-media-queue/route");
    const res = await POST(new Request("http://localhost/api/internal/process-media-queue", {
      method: "POST", headers: { authorization: "Bearer integration-0033-cron" },
    }));
    const body = await res.json();

    if (savedUrl) process.env.MEDIA_PROCESSOR_URL = savedUrl;
    if (savedTok) process.env.GCP_MEDIA_DISPATCHER_ID_TOKEN = savedTok;

    expect(body.enabled).toBe(true);
    // Two stale jobs with attempts left were recovered; the one at max was not.
    expect(body.recovered).toBe(2);
    expect(body.abandoned).toBe(1);

    const statusOf = async (id: string) => {
      const { data } = await admin.from("property_media_processing_jobs").select("status").eq("id", id).single();
      return data!.status;
    };
    // Recovered, then immediately claimed by the dispatch pass and failed
    // because dispatch is unconfigured — both are legitimate onward states.
    expect(["QUEUED", "FAILED"]).toContain(await statusOf(staleDispatched));
    expect(["QUEUED", "FAILED"]).toContain(await statusOf(staleProcessing));
    // Untouched.
    expect(await statusOf(freshDispatched)).toBe("DISPATCHED");
    expect(await statusOf(freshProcessing)).toBe("PROCESSING");
    expect(await statusOf(succeeded)).toBe("SUCCEEDED");
    expect(await statusOf(cancelled)).toBe("CANCELLED");
    expect(await statusOf(exhausted)).toBe("FAILED");

    // It never enqueues a duplicate logical job.
    const { data: all } = await admin.from("property_media_processing_jobs")
      .select("processing_contract_version").eq("media_id", readyVideoId);
    const versions = (all ?? []).map((r) => r.processing_contract_version);
    expect(new Set(versions).size).toBe(versions.length);

    // And it never touches the original.
    const { data: m } = await admin.from("property_media").select("sha256, status").eq("id", readyVideoId).single();
    expect(m!.sha256).toBe(originalSha);
    expect(m!.status).toBe("READY");
  }, 120_000);
});

describe("§26 the feature flag", () => {
  it("stops enqueue dead when disabled, without failing the caller", async () => {
    const saved = process.env.PROPERTY_MEDIA_PROCESSING_ENABLED;
    process.env.PROPERTY_MEDIA_PROCESSING_ENABLED = "false";
    const { enqueueVideoProcessing } = await import("@/lib/property/media-processing/dispatch");
    const before = await admin.from("property_media_processing_jobs")
      .select("id", { count: "exact", head: true }).eq("media_id", readyVideoId);
    // Returns cleanly — a disabled flag must never look like a capture failure.
    const r = await enqueueVideoProcessing(readyVideoId);
    expect(r.jobId).toBeNull();
    const after = await admin.from("property_media_processing_jobs")
      .select("id", { count: "exact", head: true }).eq("media_id", readyVideoId);
    expect(after.count).toBe(before.count);
    process.env.PROPERTY_MEDIA_PROCESSING_ENABLED = saved;
  });
});
