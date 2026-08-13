// Capture session lifecycle. Pure module: no I/O.
//
// ── WHAT A SESSION IS ──────────────────────────────────────────────────────
// The EXISTENCE of an ACTIVE capture session is the record that the proximity
// gate passed. There is deliberately no `is_verified` / `is_official` boolean:
// a flag can be set to false and still leave the row, which is exactly the
// "second-class capture" the product rules forbid. No pass, no row.
//
// ── WHAT A SESSION IS NOT ──────────────────────────────────────────────────
// A session is PARTICIPANT-scoped, not property-scoped and not room-scoped.
// Holding one says the person was near the property recently. It grants NO
// authority over any particular room — private-room authority is a separate
// check that still has to pass, every time.

import { MOVE_IN_CAPTURE_SESSION_TTL_MINUTES } from "./proximity";

export const CAPTURE_SESSION_STATUSES = ["ACTIVE", "EXPIRED", "CLOSED"] as const;
export type CaptureSessionStatus = (typeof CAPTURE_SESSION_STATUSES)[number];

export interface CaptureSessionLike {
  status: CaptureSessionStatus;
  startedAt: string | Date;
  expiresAt: string | Date;
}

function toMs(v: string | Date): number {
  return v instanceof Date ? v.getTime() : Date.parse(v);
}

/** When a session started now would expire. */
export function sessionExpiryFrom(startedAt: Date): Date {
  return new Date(
    startedAt.getTime() + MOVE_IN_CAPTURE_SESSION_TTL_MINUTES * 60_000,
  );
}

/**
 * Is this session usable right now?
 *
 * Expiry is evaluated as a READ-TIME PROJECTION against the server's clock, not
 * as a stored flag: a row whose expires_at has passed is not usable even if
 * nothing has got round to marking it EXPIRED. Relying on a background job (or
 * worse, a browser timer) to flip a status would leave a window where a stale
 * session still reads as ACTIVE.
 */
export function isSessionUsable(
  session: CaptureSessionLike,
  now: Date,
): boolean {
  if (session.status !== "ACTIVE") return false;
  const expires = toMs(session.expiresAt);
  if (!Number.isFinite(expires)) return false;
  return expires > now.getTime();
}

/** Whole minutes left, floored at 0. For an approximate UI hint only. */
export function sessionMinutesRemaining(
  session: CaptureSessionLike,
  now: Date,
): number {
  const ms = toMs(session.expiresAt) - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.floor(ms / 60_000);
}

export type SessionReuseDecision =
  | { action: "REUSE"; reason: "STILL_VALID" }
  | { action: "CREATE"; reason: "NONE_EXISTS" | "EXPIRED" | "NOT_ACTIVE" };

/**
 * THE RETRY RULE. Tapping "Check location" repeatedly must not mint a pile of
 * sessions.
 *
 * If the participant already holds a usable session for this inspection, REUSE
 * it — the new successful check does not extend it either, so a session cannot
 * be walked forward indefinitely by re-checking. Otherwise create one.
 *
 * Reuse rather than replace, because replacing would let a retry silently reset
 * the clock, which is the same thing as having no TTL.
 *
 * Gate ATTEMPTS are still recorded every time — each is an audit fact. Only
 * session creation is deduplicated.
 */
export function decideSessionReuse(
  existing: CaptureSessionLike | null,
  now: Date,
): SessionReuseDecision {
  if (!existing) return { action: "CREATE", reason: "NONE_EXISTS" };
  if (existing.status !== "ACTIVE") return { action: "CREATE", reason: "NOT_ACTIVE" };
  if (!isSessionUsable(existing, now)) return { action: "CREATE", reason: "EXPIRED" };
  return { action: "REUSE", reason: "STILL_VALID" };
}

// ── Capture eligibility ────────────────────────────────────────────────────

import type { InspectionStatus } from "./inspection";

/**
 * Which inspection states permit new capture.
 *
 * IN_PROGRESS only, chosen deliberately over IN_PROGRESS + REVIEW.
 *
 * REVIEW means "the room workflow is finished and someone is checking it". If
 * new evidence could arrive during REVIEW, then what a reviewer looked at and
 * what the inspection contains could differ — the reviewed set would be a
 * moving target. The correct move when REVIEW turns up a gap is to send the
 * inspection back to IN_PROGRESS, which the status machine already allows
 * (REVIEW → IN_PROGRESS). That keeps "what was reviewed" answerable.
 *
 * DRAFT and READY have no room work under way; COMPLETED and CANCELLED are
 * terminal and must never accept new evidence.
 */
export const CAPTURE_ELIGIBLE_INSPECTION_STATUSES: readonly InspectionStatus[] = [
  "IN_PROGRESS",
];

export function inspectionAllowsCapture(status: InspectionStatus): boolean {
  return CAPTURE_ELIGIBLE_INSPECTION_STATUSES.includes(status);
}

/** Participant states that may capture. Mirrors the room-work rule. */
export function participantAllowsCapture(status: string): boolean {
  return status === "ACTIVE";
}

/**
 * Is the capture feature switched on?
 *
 * Dark by default: anything other than the literal "true" is off, so an unset,
 * empty or typo'd value fails closed. Checked in the SERVER ACTION, not only in
 * the UI — hiding a button is not a control.
 */
export function isCaptureEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.PROPERTY_MOVE_IN_CAPTURE_ENABLED === "true";
}
