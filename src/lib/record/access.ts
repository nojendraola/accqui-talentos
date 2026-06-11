// Move-in record access — the accepted beta invite IS the access grant.
//
// No role changes anywhere in this module: tenants stay role-null in
// profiles. A user can use /record iff a beta_invites row has
// accepted_by = their user id. Admin-side mint/revoke lives elsewhere;
// this module only answers "does this user have access?" and performs
// the accept itself.
//
// Token security (same approach as the admin invites in
// src/app/admin/team/actions.ts): the plaintext token only ever lives in
// the URL we email. We store sha256(token + pepper) in token_hash, so a
// DB leak can't yield working accept URLs.
//
// Server-only: uses the service role. Do not import from a "use client"
// module.

import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";

const CONTACT = "hello@accqui.com";

/**
 * sha256(token + pepper) — must stay identical to the hashing used when
 * the invite is minted, or accept lookups will never match.
 */
export function hashBetaInviteToken(token: string): string {
  const pepper = process.env.OTP_PEPPER ?? "";
  return createHash("sha256").update(token + pepper).digest("hex");
}

/**
 * True iff this user has accepted a beta invite. Single cheap query —
 * safe to call on every /record request.
 *
 * On a query error we deny (and log loudly) rather than grant: the gate
 * must fail closed.
 */
export async function hasMoveInAccess(userId: string): Promise<boolean> {
  if (!userId) return false;

  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("beta_invites")
    .select("id")
    .eq("accepted_by", userId)
    .limit(1);

  if (error) {
    console.error("[record-access] hasMoveInAccess query failed:", error.message);
    return false;
  }
  return (data?.length ?? 0) > 0;
}

export interface AcceptBetaInviteResult {
  ok: boolean;
  /** User-facing. Truthful, calm; safe to render as-is. */
  message: string;
  /** Set when a matching invite row was found — used for audit logging. */
  inviteId?: string;
}

/**
 * Accept a beta invite: hash the plaintext token, match a pending
 * unexpired unrevoked row, stamp accepted_at/accepted_by.
 *
 * Idempotent: re-accepting an invite this user already accepted returns
 * ok (even if it has since expired or been revoked — the accepted row is
 * the grant, and it already exists).
 *
 * Caller must have authenticated the user; userId is trusted here.
 */
export async function acceptBetaInvite(
  tokenPlaintext: string,
  userId: string,
): Promise<AcceptBetaInviteResult> {
  if (
    !tokenPlaintext ||
    typeof tokenPlaintext !== "string" ||
    tokenPlaintext.length < 16 ||
    !userId
  ) {
    return { ok: false, message: "We don't recognise this invite link." };
  }

  const admin = supabaseAdmin();
  const token_hash = hashBetaInviteToken(tokenPlaintext);

  const { data: invite, error: lookupErr } = await admin
    .from("beta_invites")
    .select("id, email, expires_at, accepted_at, accepted_by, revoked_at")
    .eq("token_hash", token_hash)
    .maybeSingle();

  if (lookupErr) {
    console.error("[record-access] invite lookup failed:", lookupErr.message);
    return {
      ok: false,
      message: "Something went wrong at our end. Please try again in a moment.",
    };
  }
  if (!invite) {
    return { ok: false, message: "We don't recognise this invite link." };
  }

  // Already accepted — idempotent for the same user, refusal for anyone else.
  if (invite.accepted_at) {
    if (invite.accepted_by === userId) {
      return {
        ok: true,
        message: "Your record is already unlocked.",
        inviteId: invite.id,
      };
    }
    return {
      ok: false,
      message: `This invite has already been used by another account. If that doesn't sound right, email ${CONTACT} and we'll look into it.`,
      inviteId: invite.id,
    };
  }

  if (invite.revoked_at) {
    return {
      ok: false,
      message: `This invite is no longer active. If you weren't expecting that, email ${CONTACT}.`,
      inviteId: invite.id,
    };
  }

  if (Date.parse(invite.expires_at) < Date.now()) {
    return {
      ok: false,
      message: `This invite link has expired. Email ${CONTACT} and we'll send you a fresh one.`,
      inviteId: invite.id,
    };
  }

  // Conditional update — `.is("accepted_at", null)` means a concurrent
  // accept can't be overwritten; exactly one request wins the row.
  const { data: updated, error: updateErr } = await admin
    .from("beta_invites")
    .update({
      accepted_at: new Date().toISOString(),
      accepted_by: userId,
    })
    .eq("id", invite.id)
    .is("accepted_at", null)
    .select("id");

  if (updateErr) {
    console.error("[record-access] accept update failed:", updateErr.message);
    return {
      ok: false,
      message: "We couldn't unlock your record just then. Please try again.",
      inviteId: invite.id,
    };
  }

  if (!updated || updated.length === 0) {
    // Lost the race between our read and write — re-check who won.
    const { data: recheck } = await admin
      .from("beta_invites")
      .select("accepted_by")
      .eq("id", invite.id)
      .maybeSingle();
    if (recheck?.accepted_by === userId) {
      return {
        ok: true,
        message: "Your record is already unlocked.",
        inviteId: invite.id,
      };
    }
    return {
      ok: false,
      message: `This invite has already been used by another account. If that doesn't sound right, email ${CONTACT} and we'll look into it.`,
      inviteId: invite.id,
    };
  }

  return { ok: true, message: "Your record is unlocked.", inviteId: invite.id };
}
