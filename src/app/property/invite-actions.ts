"use server";

// Housemate invitations — the read side, and the share link.
//
// The WRITES already existed: `inviteOccupant` mints a bounded, hashed,
// single-use invitation and `acceptPropertyInvitation` redeems it. Neither had
// a caller. This file adds only what a UI needs on top of them, and takes care
// not to become a second way of doing what they already do.
//
// ── WHAT AN INVITE LINK IS ─────────────────────────────────────────────────
// The plaintext token is returned by `inviteOccupant` EXACTLY ONCE, at mint
// time — only its `sha256(token + OTP_PEPPER)` is stored. So the link cannot be
// re-read later, by us or by anyone with database access, and this file has no
// endpoint that could hand one back. If the inviter loses it they revoke and
// re-invite; that is the correct trade for a credential that grants standing
// at somebody's home.
//
// NOTE: no type is exported from this "use server" module. Every export here
// becomes a callable action reference, and a re-exported type compiles to an
// undefined runtime identifier — a 500 on any page that imports it.

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getPropertyAuthority } from "@/lib/property/access";
import { hashPropertyInviteToken } from "@/lib/property/invitations";
import type { PendingInvite, InviteeView } from "@/lib/property/invites";

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/**
 * Invitations still outstanding on a property, for the person who can manage it.
 *
 * Never the token or its hash — only whether one is live, who it was sent to,
 * and when it lapses. Someone who can invite already knows the email they used.
 */
export async function listPendingInvites(
  propertyId: string,
): Promise<PendingInvite[]> {
  const userId = await currentUserId();
  if (!userId) return [];

  const authority = await getPropertyAuthority(String(propertyId ?? ""), userId);
  if (!authority.canManage || !authority.occupancy) return [];

  const { data } = await supabaseAdmin()
    .from("property_invitations")
    .select("id, invited_email, proposed_starts_on, expires_at, status")
    .eq("property_id", propertyId)
    .eq("status", "PENDING")
    .order("created_at", { ascending: false });

  return (data ?? []).map((i) => ({
    id: i.id,
    invitedEmail: i.invited_email,
    startsOn: i.proposed_starts_on,
    expiresAt: i.expires_at,
  }));
}

/**
 * Withdraw an invitation that has not been accepted.
 *
 * Guarded on `status = 'PENDING'`, so this can never retract standing somebody
 * already holds — an accepted invitation produced an occupancy, and occupancies
 * end through their own audited path, not by deleting the paperwork.
 */
export async function revokePropertyInvitation(
  propertyId: string,
  invitationId: string,
): Promise<{ ok: boolean; message?: string }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: "Please sign in first." };

  const authority = await getPropertyAuthority(String(propertyId ?? ""), userId);
  if (!authority.canManage) {
    return { ok: false, message: "You don't have permission to do that." };
  }

  const { data } = await supabaseAdmin()
    .from("property_invitations")
    .update({ status: "REVOKED" })
    .eq("id", invitationId)
    .eq("property_id", propertyId)
    .eq("status", "PENDING")
    .select("id")
    .maybeSingle();

  return data
    ? { ok: true }
    : { ok: false, message: "That invitation has already been used or withdrawn." };
}

/**
 * What the join page may say about an invitation, BEFORE anyone signs in.
 *
 * ── DELIBERATELY THIN ──────────────────────────────────────────────────────
 * The address, the household, who invited them and how many people live there
 * are all absent. Whoever holds this link may not be the person it was sent to
 * — a forwarded message, a shared phone, a guessed token — and none of that is
 * knowable until they authenticate. So an unauthenticated holder learns only
 * that a link is live, which is the least that still lets the page say
 * something true instead of showing a blank sign-in.
 *
 * An expired, revoked or unknown token all return the same `valid: false`. A
 * prober cannot tell a wrong token from a lapsed one.
 */
export async function peekInvitation(token: string): Promise<InviteeView> {
  if (!token || token.length < 32) return { valid: false };

  let tokenHash: string;
  try {
    tokenHash = hashPropertyInviteToken(token);
  } catch {
    // OTP_PEPPER absent. Fail closed rather than compare an unsalted digest.
    return { valid: false };
  }

  const { data } = await supabaseAdmin()
    .from("property_invitations")
    .select("status, expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (!data || data.status !== "PENDING") return { valid: false };
  if (Date.parse(data.expires_at) < Date.now()) return { valid: false };
  return { valid: true, expiresAt: data.expires_at };
}
