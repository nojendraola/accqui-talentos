"use server";

// Server actions for the London beta cohort (/admin/beta-cohort).
//
// Write actions, all gated by requireAdmin, each writing an audit_logs row:
//   createBetaInvite(email, waitlistId?) — mint token, store hash, email the
//                                          one-time /record/accept/<token> URL
//   resendBetaInvite(id)                 — revoke the old row, mint + send fresh
//   revokeBetaInvite(id)                 — mark revoked; the link stops working
//
// Read helpers for the page (also admin-gated):
//   listBetaInvites()           — every invite, newest first
//   listLondonWaitlistCandidates() — London waitlist rows with no live invite
//   getCohortCounts()           — header tile numbers, COUNT-only queries
//
// Token security mirrors src/app/admin/team/actions.ts: the plaintext token
// only ever lives in the emailed URL; we store sha256(token + pepper), so a
// DB leak can't yield valid accept URLs.
//
// Privacy posture: move_in_records / move_in_photos are owner-only by policy
// (no admin SELECT). The count queries below use head-only COUNT requests and
// select no content columns — counts are the ONLY thing admin ever reads.

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { sendBetaInvite } from "@/lib/email/resend";
// Mint and accept must hash identically — import the accept side's helper
// rather than duplicating the scheme (drift here = invites that never match).
import { hashBetaInviteToken } from "@/lib/record/access";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const INVITE_TTL_DAYS = 14;

export interface BetaInviteResult {
  ok: boolean;
  message: string;
}

function getOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com"
  );
}

function genToken(): string {
  // 32 random bytes → 64-char hex string.
  return randomBytes(32).toString("hex");
}

// ─── Create ────────────────────────────────────────────────────────────────

export async function createBetaInvite(
  rawEmail: string,
  waitlistId?: string | null,
): Promise<BetaInviteResult> {
  const ctx = await requireAdmin();

  const email = (rawEmail ?? "").trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email) || email.length > 254) {
    return { ok: false, message: "Please enter a valid email address." };
  }

  const admin = supabaseAdmin();

  // Someone who already accepted has their place — a fresh invite is noise.
  const { data: accepted } = await admin
    .from("beta_invites")
    .select("id")
    .eq("email", email)
    .not("accepted_at", "is", null)
    .limit(1)
    .maybeSingle();
  if (accepted) {
    return { ok: false, message: `${email} has already accepted a beta invite.` };
  }

  // Revoke any prior pending invite — the DB enforces one live invite per
  // email (partial unique index), so clear the slot before inserting.
  await admin
    .from("beta_invites")
    .update({ revoked_at: new Date().toISOString() })
    .eq("email", email)
    .is("accepted_at", null)
    .is("revoked_at", null);

  const token = genToken();
  const token_hash = hashBetaInviteToken(token);
  const expiresAt = new Date(
    Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: row, error: insertErr } = await admin
    .from("beta_invites")
    .insert({
      email,
      token_hash,
      invited_by: ctx.userId,
      expires_at: expiresAt,
      waitlist_id: waitlistId ?? null,
    })
    .select("id")
    .single();
  if (insertErr || !row) {
    console.error("[beta-invite] insert failed:", insertErr?.message);
    return { ok: false, message: "Couldn't create the invite. Please try again." };
  }

  try {
    const acceptUrl = `${getOrigin()}/record/accept/${token}`;
    await sendBetaInvite(email, acceptUrl);
  } catch (err) {
    console.error("[beta-invite] sendBetaInvite failed:", err);
    // Don't strand a half-committed invite — revoke it so a retry is clean.
    await admin
      .from("beta_invites")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", row.id);
    return {
      ok: false,
      message: "We saved the invite but couldn't email it. Please try again.",
    };
  }

  await logAudit({
    action: "beta_invite_create",
    entityType: "beta_invite",
    entityId: row.id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { invited_email: email, waitlist_id: waitlistId ?? null },
  });

  revalidatePath("/admin/beta-cohort");
  return { ok: true, message: `Invite sent to ${email}.` };
}

// ─── Resend ────────────────────────────────────────────────────────────────

export async function resendBetaInvite(
  inviteId: string,
): Promise<BetaInviteResult> {
  const ctx = await requireAdmin();

  if (!inviteId || typeof inviteId !== "string") {
    return { ok: false, message: "Bad invite id." };
  }

  const admin = supabaseAdmin();
  const { data: existing } = await admin
    .from("beta_invites")
    .select("id, email, waitlist_id, accepted_at, revoked_at")
    .eq("id", inviteId)
    .maybeSingle();
  if (!existing) return { ok: false, message: "Invite not found." };
  if (existing.accepted_at) return { ok: false, message: "Already accepted." };
  if (existing.revoked_at) {
    return { ok: false, message: "Invite was revoked. Create a new one." };
  }

  // Revoke + recreate as the simplest atomic re-issue — fresh token, fresh expiry.
  await admin
    .from("beta_invites")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", inviteId);

  await logAudit({
    action: "beta_invite_resend",
    entityType: "beta_invite",
    entityId: inviteId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { invited_email: existing.email },
  });

  // createBetaInvite keeps token + email + audit logic in one place.
  return createBetaInvite(existing.email, existing.waitlist_id);
}

// ─── Revoke ────────────────────────────────────────────────────────────────

export async function revokeBetaInvite(
  inviteId: string,
): Promise<BetaInviteResult> {
  const ctx = await requireAdmin();

  if (!inviteId || typeof inviteId !== "string") {
    return { ok: false, message: "Bad invite id." };
  }

  const admin = supabaseAdmin();

  const { data: existing } = await admin
    .from("beta_invites")
    .select("id, email, accepted_at, revoked_at")
    .eq("id", inviteId)
    .maybeSingle();
  if (!existing) return { ok: false, message: "Invite not found." };
  if (existing.accepted_at) {
    return { ok: false, message: "That invite was already accepted." };
  }
  if (existing.revoked_at) {
    return { ok: false, message: "That invite was already revoked." };
  }

  const { error } = await admin
    .from("beta_invites")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", inviteId);
  if (error) {
    console.error("[beta-invite] revoke failed:", error.message);
    return { ok: false, message: "Couldn't revoke. Please try again." };
  }

  await logAudit({
    action: "beta_invite_revoke",
    entityType: "beta_invite",
    entityId: inviteId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { invited_email: existing.email },
  });

  revalidatePath("/admin/beta-cohort");
  return { ok: true, message: "Invite revoked." };
}

// ─── Read helpers (for the /admin/beta-cohort page) ────────────────────────

export interface BetaInviteListRow {
  id: string;
  email: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  waitlist_id: string | null;
}

/** Every beta invite, newest first. Admin readable. */
export async function listBetaInvites(): Promise<BetaInviteListRow[]> {
  await requireAdmin();
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("beta_invites")
    .select("id, email, created_at, expires_at, accepted_at, revoked_at, waitlist_id")
    .order("created_at", { ascending: false });
  return data ?? [];
}

export interface WaitlistCandidate {
  id: string;
  email: string;
  created_at: string;
}

/** London waitlist members with no live (pending or accepted) invite —
 *  revoked invites don't block a re-invite. Oldest signup first, so the
 *  people who have waited longest surface at the top of the picker. */
export async function listLondonWaitlistCandidates(): Promise<WaitlistCandidate[]> {
  await requireAdmin();
  const admin = supabaseAdmin();
  const [{ data: waitlistRows }, { data: liveInvites }] = await Promise.all([
    admin
      .from("waitlist")
      .select("id, email, created_at")
      .ilike("city", "%london%")
      .order("created_at", { ascending: true }),
    admin.from("beta_invites").select("email").is("revoked_at", null),
  ]);
  const invited = new Set((liveInvites ?? []).map((r) => r.email.toLowerCase()));
  return (waitlistRows ?? []).filter((w) => !invited.has(w.email.toLowerCase()));
}

export interface CohortCounts {
  /** Live invites (pending + accepted; revoked excluded). null = count failed. */
  invited: number | null;
  accepted: number | null;
  records: number | null;
  photos: number | null;
  exports: number | null;
}

/** Header tile numbers. COUNT-only head queries — no content columns are ever
 *  selected from move_in_records / move_in_photos, keeping the no-admin-read
 *  posture true in practice, not just in policy. A failed count comes back as
 *  null so the UI can show "—" instead of lying with a zero. */
export async function getCohortCounts(): Promise<CohortCounts> {
  await requireAdmin();
  const admin = supabaseAdmin();

  const [invited, accepted, records, photos, exports] = await Promise.all([
    admin
      .from("beta_invites")
      .select("id", { count: "exact", head: true })
      .is("revoked_at", null),
    admin
      .from("beta_invites")
      .select("id", { count: "exact", head: true })
      .not("accepted_at", "is", null),
    admin.from("move_in_records").select("id", { count: "exact", head: true }),
    admin.from("move_in_photos").select("id", { count: "exact", head: true }),
    admin
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .eq("action", "record.exported"),
  ]);

  const toCount = (r: { count: number | null; error: { message: string } | null }) => {
    if (r.error) {
      console.error("[beta-cohort] count query failed:", r.error.message);
      return null;
    }
    return r.count;
  };

  return {
    invited: toCount(invited),
    accepted: toCount(accepted),
    records: toCount(records),
    photos: toCount(photos),
    exports: toCount(exports),
  };
}
