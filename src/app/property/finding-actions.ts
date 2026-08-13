"use server";

// Human-documented findings — create, withdraw, list.
//
// ── WHAT THE BROWSER SUPPLIES, AND WHAT IT CANNOT ──────────────────────────
// It sends identifiers to look things up with, plus the renter's own words:
// inspectionId, inspectionRoomId, category, description, an optional location
// note, optional media ids, and an idempotency key.
//
// It does NOT send: propertyId, occupancyId, participantId, subjectOccupancyId,
// roomScope, source, status or any timestamp. Every one of those is a claim
// about whose assertion this is, and each is derived server-side from the
// inspection outward.
//
// ── WHY THERE IS NO CAPTURE SESSION HERE ───────────────────────────────────
// Photo and video capture require a passed proximity gate because a picture
// could otherwise have been taken anywhere. A written observation has no such
// property — the renter is recording what they say they saw, and gating that on
// GPS would refuse someone the ability to write down their own account while
// standing in their own kitchen with a poor signal. Media LINKED to a finding
// was itself captured under a gate, and that lineage is enforced in the
// database.
//
// ── AUTHORITY ──────────────────────────────────────────────────────────────
// `resolveInspectionActorContext` + `authorizeRoomForEvidence`, the same pair
// the photo and video paths use. Never `getPropertyAuthority()`: it picks one
// occupancy, which is wrong for anything a person can do twice.

import { randomUUID } from "node:crypto";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { logAudit } from "@/lib/audit";
import {
  resolveInspectionActorContext,
  authorizeRoomForEvidence,
  type AuthorizationDenial,
} from "@/lib/property/media-authorization";
import {
  deriveFindingPrivacy,
  inspectionAllowsFindings,
  isValidIdempotencyKey,
  normaliseFindingText,
  withdrawalOutcome,
  type FindingCategory,
  type FindingStatus,
} from "@/lib/property/findings";
import { isUuid } from "@/lib/property/media";

// ── Public shapes ──────────────────────────────────────────────────────────

/** The safe projection. No object paths, no occupancy ids, no hashes. */
export interface PropertyFindingView {
  id: string;
  inspectionRoomId: string;
  category: FindingCategory;
  description: string;
  locationDescription: string | null;
  status: FindingStatus;
  documentedAt: string;
  withdrawnAt: string | null;
  /** Media ids only — the caller resolves views through the media read path. */
  mediaIds: string[];
  /** True when the caller is the documenter. V1: always true, by policy. */
  isMine: boolean;
}

export type FindingRejection =
  | AuthorizationDenial
  | "NOT_FOUND"
  | "DESCRIPTION_REQUIRED"
  | "DESCRIPTION_TOO_LONG"
  | "LOCATION_TOO_LONG"
  | "CATEGORY_INVALID"
  | "IDEMPOTENCY_KEY_INVALID"
  | "MEDIA_NOT_PERMITTED"
  | "FAILED";

export type CreateFindingResult =
  | { ok: true; finding: PropertyFindingView; deduplicated: boolean }
  | { ok: false; code: FindingRejection; message: string };

export type WithdrawFindingResult =
  | { ok: true; finding: PropertyFindingView }
  | { ok: false; code: FindingRejection; message: string };

const MESSAGES: Record<string, string> = {
  NOT_ELIGIBLE: "You can't document findings on this inspection right now.",
  ROOM_NOT_PERMITTED: "You can't document findings in this room.",
  SESSION_EXPIRED: "Your session has expired.",
  BAD_REQUEST: "Something about that request wasn't right.",
  NOT_FOUND: "We couldn't find that.",
  DESCRIPTION_REQUIRED: "Please describe what you noticed.",
  DESCRIPTION_TOO_LONG: "That description is too long.",
  LOCATION_TOO_LONG: "That location note is too long.",
  CATEGORY_INVALID: "Please choose a category.",
  IDEMPOTENCY_KEY_INVALID: "Something about that request wasn't right.",
  MEDIA_NOT_PERMITTED: "Some of that evidence can't be attached to this finding.",
  FAILED: "We couldn't save that. Please try again.",
};

const deny = (code: FindingRejection) =>
  ({ ok: false as const, code, message: MESSAGES[code] ?? MESSAGES.FAILED });

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

// ── 1. CREATE ──────────────────────────────────────────────────────────────

export interface CreateFindingInput {
  inspectionId: string;
  inspectionRoomId: string;
  category: string;
  description: string;
  locationDescription?: string | null;
  mediaIds?: string[];
  idempotencyKey: string;
}

/**
 * Document a condition.
 *
 * The whole context is re-resolved from the inspection outward on every call —
 * a participant can be revoked and an inspection can close between opening the
 * form and submitting it.
 */
export async function createPropertyFinding(
  input: CreateFindingInput,
): Promise<CreateFindingResult> {
  const userId = await currentUserId();
  if (!userId) return deny("NOT_ELIGIBLE");

  if (!isValidIdempotencyKey(input.idempotencyKey)) return deny("IDEMPOTENCY_KEY_INVALID");

  const text = normaliseFindingText({
    category: input.category,
    description: input.description,
    locationDescription: input.locationDescription,
  });
  if (!text.ok) return deny(text.code);

  const resolved = await resolveInspectionActorContext(input.inspectionId, userId);
  if ("deny" in resolved) return deny(resolved.deny);
  const ctx = resolved.ctx;

  // Restated even though `authorizeRoomForEvidence` also checks the inspection
  // status: findings have their OWN eligibility rule, and a future divergence
  // between capturing and documenting must fail loudly rather than silently
  // inherit whichever rule happened to be checked first.
  //
  // The participant's ACTIVE state is not re-checked here because
  // `resolveInspectionActorContext` already refuses anything else before
  // returning — re-reading it would imply a second source of truth.
  if (!inspectionAllowsFindings(ctx.inspectionStatus)) return deny("NOT_ELIGIBLE");

  const authorized = await authorizeRoomForEvidence(ctx, input.inspectionRoomId);
  if ("deny" in authorized) return deny(authorized.deny);
  const room = authorized.room;

  const privacy = deriveFindingPrivacy(room.scope, ctx.occupancyId);

  const db = supabaseAdmin();
  const findingId = randomUUID();

  const { data: created, error: insertError } = await db
    .from("property_findings")
    .insert({
      id: findingId,
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_room_id: room.inspectionRoomId,
      documented_by_occupancy_id: ctx.occupancyId,
      documented_by_participant_id: ctx.participantId,
      room_scope_snapshot: privacy.roomScopeSnapshot,
      subject_occupancy_id: privacy.subjectOccupancyId,
      category: input.category as FindingCategory,
      description: text.value.description,
      location_description: text.value.locationDescription,
      source: "MANUAL",
      status: "DOCUMENTED",
      idempotency_key: input.idempotencyKey,
    })
    .select("*")
    .maybeSingle();

  let row = created;
  let deduplicated = false;

  if (insertError) {
    // 23505 on the idempotency index means this exact submission already
    // landed — a double tap or a retried request. That is the desired end
    // state, not a failure, so resolve to the existing finding.
    if (insertError.code === "23505") {
      const { data: existing } = await db
        .from("property_findings")
        .select("*")
        .eq("documented_by_participant_id", ctx.participantId)
        .eq("inspection_room_id", room.inspectionRoomId)
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (!existing) return deny("FAILED");
      row = existing;
      deduplicated = true;
    } else {
      console.error("[property-finding] insert failed:", insertError.message);
      return deny("FAILED");
    }
  }
  if (!row) return deny("FAILED");

  // ── Evidence links ──
  // Lineage is enforced by a database trigger, so a foreign or wrong-scope media
  // id is refused there too. It is checked here as well to give an honest
  // rejection rather than a generic failure, and so a partially-linked finding
  // never survives.
  const mediaIds = Array.from(new Set((input.mediaIds ?? []).filter((m) => isUuid(m))));
  if (mediaIds.length > 0 && !deduplicated) {
    const { error: linkError } = await db
      .from("property_finding_media")
      .insert(mediaIds.map((mediaId) => ({ finding_id: row!.id, media_id: mediaId })));
    if (linkError) {
      // The finding without its evidence is a misleading half-record. Remove it
      // and refuse, rather than leaving an assertion whose support silently
      // vanished.
      await db.from("property_finding_media").delete().eq("finding_id", row.id);
      await db.from("property_findings").delete().eq("id", row.id);
      console.error("[property-finding] evidence link refused:", linkError.message);
      return deny("MEDIA_NOT_PERMITTED");
    }
  }

  await logAudit({
    action: "property_finding.created",
    actorId: userId,
    entityType: "property_finding",
    entityId: row.id,
    // Summary only. No description text, no location note, no object paths.
    metadata: {
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_room_id: room.inspectionRoomId,
      category: row.category,
      source: row.source,
      room_scope: row.room_scope_snapshot,
      media_count: mediaIds.length,
      deduplicated,
    },
  });

  return { ok: true, finding: await toFindingView(row, mediaIds), deduplicated };
}

// ── 2. WITHDRAW ────────────────────────────────────────────────────────────

/**
 * Withdraw a finding.
 *
 * Only the documenter, and never a delete. The row, its evidence links, the
 * original media and the audit trail all survive — withdrawing is a renter
 * saying "I no longer stand behind this", which is a different fact from it
 * never having existed, and a later report needs to be able to tell them apart.
 */
export async function withdrawPropertyFinding(findingId: string): Promise<WithdrawFindingResult> {
  const userId = await currentUserId();
  if (!userId) return deny("NOT_ELIGIBLE");
  if (!isUuid(findingId)) return deny("BAD_REQUEST");

  const db = supabaseAdmin();
  const { data: finding } = await db
    .from("property_findings")
    .select("*")
    .eq("id", findingId)
    .maybeSingle();
  if (!finding) return deny("NOT_FOUND");

  const resolved = await resolveInspectionActorContext(finding.inspection_id, userId);
  if ("deny" in resolved) return deny("NOT_FOUND");
  const ctx = resolved.ctx;

  // Only the documenting occupancy. Deliberately reported as NOT_FOUND: telling
  // a stranger that a finding exists but is not theirs is itself a disclosure.
  if (finding.documented_by_occupancy_id !== ctx.occupancyId) return deny("NOT_FOUND");

  const outcome = withdrawalOutcome(finding.status);
  if (outcome === "ILLEGAL") return deny("FAILED");

  let row = finding;
  if (outcome === "WITHDRAW") {
    const { data: updated, error } = await db
      .from("property_findings")
      .update({ status: "WITHDRAWN", withdrawn_at: new Date().toISOString() })
      .eq("id", findingId)
      .eq("status", "DOCUMENTED")
      .select("*")
      .maybeSingle();
    if (error) {
      console.error("[property-finding] withdraw failed:", error.message);
      return deny("FAILED");
    }
    // Zero rows means a concurrent withdrawal won. That is the desired end
    // state, so re-read rather than report a failure.
    row = updated ?? finding;

    await logAudit({
      action: "property_finding.withdrawn",
      actorId: userId,
      entityType: "property_finding",
      entityId: findingId,
      metadata: {
        property_id: finding.property_id,
        inspection_id: finding.inspection_id,
        inspection_room_id: finding.inspection_room_id,
        category: finding.category,
      },
    });
  }

  const { data: links } = await db
    .from("property_finding_media")
    .select("media_id")
    .eq("finding_id", findingId);

  return { ok: true, finding: await toFindingView(row, (links ?? []).map((l) => l.media_id)) };
}

// ── 3. LIST ────────────────────────────────────────────────────────────────

/**
 * The findings this caller may see for one inspection.
 *
 * V1 is documenter-only, matching the RLS policy. The service role is used so
 * the query can join evidence links, so the ownership predicate is applied
 * HERE, explicitly — the service role bypasses RLS, and relying on the policy we
 * just stepped around would be a missing boundary.
 */
export async function listPropertyFindings(
  inspectionId: string,
): Promise<{ ok: true; findings: PropertyFindingView[] } | { ok: false; code: FindingRejection }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, code: "NOT_ELIGIBLE" };
  if (!isUuid(inspectionId)) return { ok: false, code: "BAD_REQUEST" };

  const resolved = await resolveInspectionActorContext(inspectionId, userId);
  if ("deny" in resolved) return { ok: false, code: resolved.deny };
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { data: rows } = await db
    .from("property_findings")
    .select("*")
    .eq("inspection_id", inspectionId)
    .eq("documented_by_occupancy_id", ctx.occupancyId)
    .order("documented_at", { ascending: false });

  const findings = rows ?? [];
  if (findings.length === 0) return { ok: true, findings: [] };

  const { data: links } = await db
    .from("property_finding_media")
    .select("finding_id, media_id")
    .in("finding_id", findings.map((f) => f.id));

  const byFinding = new Map<string, string[]>();
  for (const l of links ?? []) {
    byFinding.set(l.finding_id, [...(byFinding.get(l.finding_id) ?? []), l.media_id]);
  }

  return {
    ok: true,
    findings: await Promise.all(
      findings.map((f) => toFindingView(f, byFinding.get(f.id) ?? [])),
    ),
  };
}

// ── Projection ─────────────────────────────────────────────────────────────

/**
 * The safe projection.
 *
 * Never carries the occupancy ids, the participant, the property id, the
 * idempotency key or anything about location beyond the renter's own note. Media
 * is returned as IDS only — resolving those to viewable URLs goes through the
 * existing media read path, which applies its own privacy rules. A finding must
 * not become a second, wider route to evidence bytes.
 */
type PropertyFindingRow = Database["public"]["Tables"]["property_findings"]["Row"];

async function toFindingView(
  row: PropertyFindingRow,
  mediaIds: string[],
): Promise<PropertyFindingView> {
  return {
    id: row.id,
    inspectionRoomId: row.inspection_room_id,
    category: row.category as FindingCategory,
    description: row.description,
    locationDescription: row.location_description,
    status: row.status as FindingStatus,
    documentedAt: row.documented_at,
    withdrawnAt: row.withdrawn_at,
    mediaIds,
    isMine: true,
  };
}
