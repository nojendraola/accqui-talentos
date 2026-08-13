// Property invitations — token hashing and THE BACKDATE RULE.
//
// Token security mirrors the proven pattern in src/lib/record/access.ts and the
// admin invites: the plaintext token only ever exists in the URL we send, and we
// store sha256(token + pepper). A database leak therefore yields no working
// accept links.
//
// DIFFERENCE FROM THE EXISTING PATTERN, deliberately: hashPropertyInviteToken
// FAILS CLOSED when OTP_PEPPER is unset, where hashBetaInviteToken falls back to
// an empty pepper. An unsalted invite hash is a weaker artefact than it looks,
// and this surface is new, so there is no compatibility reason to inherit the
// fallback.
//
// ── THE BACKDATE RULE ──────────────────────────────────────────────────────
// Threat: property-scoped collaboration is bounded by OVERLAPPING OCCUPANCY
// PERIOD. Once evidence access lands, an occupancy that starts earlier sees more
// of the household's history. If an inviter could choose an arbitrary
// starts_on, they could mint an occupancy dated years back and hand a stranger a
// housemate's entire record. Nothing about that requires a bug — only a missing
// rule.
//
// Rule, enforced in BOTH this module and migration 0027's
// property_invitation_guard() trigger. The three bounds are NOT the same kind
// of rule, and conflating them is how one gets loosened by accident:
//
//   (1) proposed_starts_on >= the INVITING occupancy's own starts_on
//       *** THE SECURITY INVARIANT. *** Not a tunable. It is what makes
//       "normal invitation acceptance cannot manufacture arbitrary historical
//       overlap" true: an inviter can only ever grant a window they themselves
//       held. Removing or weakening this re-opens the attack outright.
//
//   (2) proposed_starts_on >= today - INVITE_BACKDATE_MAX_DAYS
//       *** SECURITY-RELEVANT PRODUCT POLICY. *** Bound (1) alone is not
//       sufficient: an inviter who has lived somewhere for four years could,
//       under (1) alone, legitimately date a brand-new housemate back four
//       years and hand them the household's entire history. (2) caps that
//       exposure for long-tenured inviters. The NUMBER is a product judgement
//       — 30 days covers "they moved in a few weeks ago and I'm only recording
//       it now", which is a real first-use pattern — but the EXISTENCE of the
//       bound is doing security work.
//
//   (3) proposed_starts_on <= today + INVITE_FUTURE_MAX_DAYS
//       *** INPUT SANITY ONLY. *** A typo guard, no security content. A date
//       in the future grants no historical reach by construction.
//
// The INVITEE never supplies a date. Acceptance copies the already-validated
// proposed_starts_on verbatim, so nothing on the acceptance path can influence
// it. Historical corrections outside these bounds are deliberately NOT possible
// here; they need a separate audited correction workflow, out of scope for now.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IsoDate } from "./occupancy";
import { daysBetween, isIsoDate } from "./occupancy";

/**
 * Bound (2). Security-relevant product policy — see the header. Changing this
 * widens how much household history a long-tenured inviter can grant a new
 * occupant, so it is a deliberate product decision, not a tuning knob.
 * Mirrored by v_backdate_max_days in property_invitation_guard().
 */
export const INVITE_BACKDATE_MAX_DAYS = 30;

/** Bound (3). Input sanity only — no security content. */
export const INVITE_FUTURE_MAX_DAYS = 365;

/** How long an invitation link stays usable. Operational, not security-bearing. */
export const INVITE_TTL_DAYS = 14;

/** Bytes of entropy in an invite token. 32 bytes -> 64 hex chars. */
const TOKEN_BYTES = 32;

/**
 * sha256(token + pepper). Throws when OTP_PEPPER is absent — an unsalted invite
 * hash must not be created silently.
 */
export function hashPropertyInviteToken(token: string): string {
  const pepper = process.env.OTP_PEPPER;
  if (!pepper) {
    throw new Error(
      "OTP_PEPPER is not set — refusing to hash a property invitation token unsalted.",
    );
  }
  return createHash("sha256").update(token + pepper).digest("hex");
}

/** Mint a fresh single-use token. The plaintext is returned exactly once. */
export function mintPropertyInviteToken(): { token: string; tokenHash: string } {
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  return { token, tokenHash: hashPropertyInviteToken(token) };
}

/** Constant-time hash comparison, for paths that compare two digests. */
export function inviteHashesMatch(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export interface BackdateContext {
  /** The inviting occupancy's own start date. */
  inviterStartsOn: IsoDate;
  /** Today, as an ISO date. Injected so the rule is testable. */
  today: IsoDate;
}

export type StartsOnDecision =
  | { ok: true; startsOn: IsoDate }
  | { ok: false; code: BackdateRejection; reason: string };

export type BackdateRejection =
  | "INVALID_DATE"
  | "BEFORE_INVITER_START"
  | "TOO_FAR_BACKDATED"
  | "TOO_FAR_FUTURE";

/**
 * Validate an inviter-proposed start date against the three bounds.
 *
 * Returns a typed decision rather than throwing, so the server action can
 * surface a specific, honest message.
 */
export function resolveInviteStartsOn(
  proposed: unknown,
  ctx: BackdateContext,
): StartsOnDecision {
  if (!isIsoDate(proposed)) {
    return { ok: false, code: "INVALID_DATE", reason: "That date isn't valid." };
  }
  if (!isIsoDate(ctx.inviterStartsOn) || !isIsoDate(ctx.today)) {
    return { ok: false, code: "INVALID_DATE", reason: "That date isn't valid." };
  }

  // (1) Never before the inviter's own occupancy started.
  if (proposed < ctx.inviterStartsOn) {
    return {
      ok: false,
      code: "BEFORE_INVITER_START",
      reason: "You can't set a move-in date earlier than your own.",
    };
  }

  // (2) Never more than INVITE_BACKDATE_MAX_DAYS in the past.
  if (daysBetween(proposed, ctx.today) > INVITE_BACKDATE_MAX_DAYS) {
    return {
      ok: false,
      code: "TOO_FAR_BACKDATED",
      reason: `Move-in dates can be backdated by at most ${INVITE_BACKDATE_MAX_DAYS} days.`,
    };
  }

  // (3) Typo guard.
  if (daysBetween(ctx.today, proposed) > INVITE_FUTURE_MAX_DAYS) {
    return {
      ok: false,
      code: "TOO_FAR_FUTURE",
      reason: "That move-in date is too far in the future.",
    };
  }

  return { ok: true, startsOn: proposed };
}

/**
 * The default start date when the inviter doesn't specify one: today, but never
 * earlier than the inviter's own start. Deliberately NOT the existing
 * occupants' start date — a new housemate joining in January does not get a
 * September occupancy, and therefore does not get September's history.
 */
export function defaultInviteStartsOn(ctx: BackdateContext): IsoDate {
  return ctx.today > ctx.inviterStartsOn ? ctx.today : ctx.inviterStartsOn;
}

/** Today as an ISO calendar date in Europe/London, matching the SQL side. */
export function todayInLondon(now: Date = new Date()): IsoDate {
  // en-CA renders as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
