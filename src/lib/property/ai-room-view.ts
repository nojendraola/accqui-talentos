import "server-only";

// The renter-facing room AI view. One DTO, assembled server-side.
//
// ── THIS IS A NARROWING, NOT A SERIALISATION ───────────────────────────────
// The run row carries an input fingerprint, a callback token hash, a callback
// expiry, a provider request id and the provider name. None of it belongs in a
// browser. A fingerprint tells an attacker when evidence changed; the callback
// fields are a live capability; the provider is an implementation detail a
// renter never agreed to learn about. So this file lists what goes OUT rather
// than spreading the row and deleting fields — a future column is then absent
// by default instead of leaking until somebody notices.
//
// Media is exposed only through BROWSER-SAFE derivatives: PHOTO_THUMBNAIL and
// VIDEO_POSTER. The analysis copies the model actually saw are never reachable
// from here, which is the 0034 rule and the reason `createDerivativeRead-
// Authorization` takes a KIND rather than a path.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { evidenceStorage } from "@/lib/property/evidence-storage";
import { isPropertyAiEnabled } from "@/lib/property/ai";
import {
  AI_CATEGORY_RENTER_LABEL,
  deriveRoomAiState,
  renterErrorCopy,
  shouldOfferAnalysis,
  sourceLabel,
  type RoomAiState,
  type RoomFacts,
} from "@/lib/property/move-in-supervisor";
import type { AiCategory } from "@/lib/property/ai/taxonomy";

const PREVIEW_TTL_SECONDS = 300;

export interface AiSourceMediaView {
  /** "Photo 1" / "Walkthrough". Never `m1`. */
  label: string;
  kind: "PHOTO" | "VIDEO";
  /** Browser-safe thumbnail or poster. Never an analysis derivative. */
  previewUrl: string | null;
}

export interface AiObservationCardView {
  id: string;
  /** Cautious renter-facing title, mapped from the internal code. */
  displayCategory: string;
  /** The model's wording, frozen. Shown as a suggestion, never as a finding. */
  descriptionAi: string;
  locationDescription: string | null;
  evidenceQuality: "LIMITED" | "USABLE" | "CLEAR";
  reviewStatus: string;
  sources: AiSourceMediaView[];
  /** Set once the renter has accepted it. */
  acceptedFinding: { id: string; description: string; status: string } | null;
}

export interface RoomAiView {
  inspectionRoomId: string;
  state: RoomAiState;
  canAnalyse: boolean;
  hasNewEvidence: boolean;
  run: {
    state: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
    requestedAt: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    retryAllowed: boolean;
    /** Renter-safe. Never names the provider. */
    safeError: string | null;
  } | null;
  observations: AiObservationCardView[];
  summary: {
    photoCount: number;
    videoCount: number;
    eligibleCount: number;
    pendingReviewCount: number;
    limitedEvidenceCount: number;
  };
}

/**
 * Load one room's AI view for an ALREADY-AUTHORISED actor.
 *
 * Takes a resolved occupancy rather than a user id: the caller has done the
 * authority work, and re-deriving it here from a browser-supplied room id is
 * how a private bedroom leaks.
 */
export async function buildRoomAiView(input: {
  inspectionRoomId: string;
  requestedByOccupancyId: string;
  roomScope: "SHARED" | "PRIVATE";
  subjectOccupancyId: string | null;
  roomStatus: string;
  viewerMayAct: boolean;
  displayName: string;
}): Promise<RoomAiView> {
  const db = supabaseAdmin();
  const aiEnabled = isPropertyAiEnabled();

  // Only this occupancy's own media — the V1 rule, restated at the read path.
  const { data: media } = await db
    .from("property_media")
    .select("id, media_type, thumbnail_object_path, derivative_status, analysis_object_path")
    .eq("inspection_room_id", input.inspectionRoomId)
    .eq("property_occupancy_id", input.requestedByOccupancyId)
    .eq("status", "READY");

  const rows = media ?? [];
  const photoCount = rows.filter((m) => m.media_type === "PHOTO").length;
  const videoCount = rows.filter((m) => m.media_type === "VIDEO").length;
  const eligiblePhotoCount = rows.filter(
    (m) => m.media_type === "PHOTO" && m.derivative_status === "READY" && !!m.analysis_object_path,
  ).length;

  const videoIds = rows.filter((m) => m.media_type === "VIDEO").map((m) => m.id);
  let eligibleVideoCount = 0;
  if (videoIds.length) {
    const { count } = await db
      .from("property_media_derivatives")
      .select("media_id", { count: "exact", head: true })
      .in("media_id", videoIds)
      .eq("derivative_type", "ANALYSIS_VIDEO")
      .eq("status", "READY");
    eligibleVideoCount = count ?? 0;
  }

  // Latest run for THIS requester. A housemate's run in a shared room is not
  // this renter's business and is not fetched.
  const { data: run } = await db
    .from("property_ai_runs")
    .select("id, status, error_code, dispatched_at, created_at, started_at, finished_at")
    .eq("inspection_room_id", input.inspectionRoomId)
    .eq("requested_by_occupancy_id", input.requestedByOccupancyId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // "Stale" means the evidence moved on. Compared by MEMBERSHIP against the
  // frozen run inputs rather than by re-deriving a fingerprint here, so this
  // read path cannot disagree with what the dispatcher actually sent.
  let inputsStale = false;
  if (run?.status === "SUCCEEDED") {
    const { data: frozen } = await db
      .from("property_ai_run_media").select("media_id").eq("ai_run_id", run.id);
    const frozenIds = new Set((frozen ?? []).map((f) => f.media_id));
    const eligibleNow = rows
      .filter((m) => (m.media_type === "PHOTO" && m.derivative_status === "READY") || m.media_type === "VIDEO")
      .map((m) => m.id);
    inputsStale = eligibleNow.some((id) => !frozenIds.has(id));
  }

  const outcomeUnknown = run?.status === "FAILED"
    && run.error_code === "UNKNOWN" && run.dispatched_at !== null;

  const facts: RoomFacts = {
    inspectionRoomId: input.inspectionRoomId,
    displayName: input.displayName,
    scope: input.roomScope,
    status: input.roomStatus,
    viewerMayAct: input.viewerMayAct,
    photoCount, videoCount, eligiblePhotoCount, eligibleVideoCount,
    run: run
      ? {
          status: run.status as "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED",
          errorCode: run.error_code, outcomeUnknown, inputsStale,
        }
      : null,
    pendingObservations: 0, limitedEvidenceObservations: 0, acceptedFindings: 0,
  };

  // ── observations ──
  const observations: AiObservationCardView[] = [];
  if (run) {
    const { data: obs } = await db
      .from("property_ai_observations")
      .select("id, category, description_ai, location_description, evidence_quality, review_status")
      .eq("ai_run_id", run.id)
      .order("id");

    const obsIds = (obs ?? []).map((o) => o.id);
    const [{ data: links }, { data: findings }] = await Promise.all([
      obsIds.length
        ? db.from("property_ai_observation_media").select("observation_id, media_id").in("observation_id", obsIds)
        : Promise.resolve({ data: [] as { observation_id: string; media_id: string }[] }),
      obsIds.length
        ? db.from("property_findings")
            .select("id, description, status, source_ai_observation_id")
            .in("source_ai_observation_id", obsIds)
        : Promise.resolve({ data: [] as { id: string; description: string; status: string; source_ai_observation_id: string }[] }),
    ]);

    const mediaById = new Map(rows.map((m) => [m.id, m]));
    const storage = evidenceStorage();
    // Stable ordering so "Photo 1" means the same thing between renders.
    const photoOrder = rows.filter((m) => m.media_type === "PHOTO").map((m) => m.id);

    for (const o of obs ?? []) {
      const myLinks = (links ?? []).filter((l) => l.observation_id === o.id);
      const sources: AiSourceMediaView[] = [];
      for (const l of myLinks) {
        const m = mediaById.get(l.media_id);
        if (!m) continue;
        const kind = m.media_type === "VIDEO" ? "VIDEO" as const : "PHOTO" as const;
        // BROWSER-SAFE kinds only. The analysis copy the model saw is not
        // reachable through this path by construction.
        const previewUrl = kind === "PHOTO" && m.thumbnail_object_path
          ? await storage.createDerivativeReadAuthorization(
              "PHOTO_THUMBNAIL", m.thumbnail_object_path, PREVIEW_TTL_SECONDS)
          : null;
        sources.push({
          label: sourceLabel(photoOrder.indexOf(m.id), kind),
          kind, previewUrl,
        });
      }

      const finding = (findings ?? []).find((f) => f.source_ai_observation_id === o.id);
      observations.push({
        id: o.id,
        displayCategory: AI_CATEGORY_RENTER_LABEL[o.category as AiCategory] ?? "Something worth noting",
        descriptionAi: o.description_ai,
        locationDescription: o.location_description,
        evidenceQuality: o.evidence_quality as "LIMITED" | "USABLE" | "CLEAR",
        reviewStatus: o.review_status,
        sources,
        acceptedFinding: finding
          ? { id: finding.id, description: finding.description, status: finding.status }
          : null,
      });
    }
  }

  const pending = observations.filter((o) => o.reviewStatus === "PENDING_REVIEW");
  facts.pendingObservations = pending.length;
  facts.limitedEvidenceObservations = pending.filter((o) => o.evidenceQuality === "LIMITED").length;
  facts.acceptedFindings = observations.filter((o) => o.acceptedFinding !== null).length;

  return {
    inspectionRoomId: input.inspectionRoomId,
    state: deriveRoomAiState(facts, aiEnabled),
    canAnalyse: shouldOfferAnalysis(facts, aiEnabled),
    hasNewEvidence: inputsStale,
    run: run
      ? {
          state: run.status as "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED",
          requestedAt: run.created_at,
          startedAt: run.started_at,
          finishedAt: run.finished_at,
          retryAllowed: facts.run !== null && deriveRetry(facts),
          safeError: run.status === "FAILED"
            ? renterErrorCopy(run.error_code, outcomeUnknown)
            : null,
        }
      : null,
    observations,
    summary: {
      photoCount, videoCount,
      eligibleCount: eligiblePhotoCount + eligibleVideoCount,
      pendingReviewCount: facts.pendingObservations,
      limitedEvidenceCount: facts.limitedEvidenceObservations,
    },
  };
}

function deriveRetry(facts: RoomFacts): boolean {
  // Kept as a named helper so the import stays a single source of truth.
  return facts.run?.status === "FAILED"
    && !facts.run.outcomeUnknown
    && ["PROVIDER_TIMEOUT", "PROVIDER_RATE_LIMIT", "PROVIDER_UNAVAILABLE"]
      .includes(facts.run.errorCode ?? "");
}

/** Everything a room's facts need, for the supervisor, without the DTO. */
export function factsFromView(view: RoomAiView, base: {
  displayName: string; scope: "SHARED" | "PRIVATE"; status: string; viewerMayAct: boolean;
}): RoomFacts {
  return {
    inspectionRoomId: view.inspectionRoomId,
    displayName: base.displayName, scope: base.scope, status: base.status,
    viewerMayAct: base.viewerMayAct,
    photoCount: view.summary.photoCount, videoCount: view.summary.videoCount,
    eligiblePhotoCount: view.summary.eligibleCount, eligibleVideoCount: 0,
    run: view.run
      ? {
          status: view.run.state, errorCode: null,
          outcomeUnknown: !view.run.retryAllowed && view.run.state === "FAILED",
          inputsStale: view.hasNewEvidence,
        }
      : null,
    pendingObservations: view.summary.pendingReviewCount,
    limitedEvidenceObservations: view.summary.limitedEvidenceCount,
    acceptedFindings: view.observations.filter((o) => o.acceptedFinding !== null).length,
  };
}
