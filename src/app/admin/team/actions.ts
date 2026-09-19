"use server";

// Server actions for super-admin admin-invite management.
//
// Three actions for super-admin (gated via requireSuperAdmin):
//   createAdminInviteAction(email)   — mint invite, store, send email
//   revokeAdminInviteAction(id)      — mark revoked, can't accept anymore
//   resendAdminInviteAction(id)      — resend the original email; refreshes
//                                       expires_at by 7 days
//
// One public action for the invitee:
//   acceptAdminInviteAction(token)   — must be signed-in; promotes their
//                                       profiles.role to 'admin' and
//                                       marks the invite accepted
//
// Token security: the plaintext token only ever lives in the URL we email.
// We store sha256(token + pepper) in token_hash. So a DB leak can't yield
// valid accept URLs.

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireSuperAdmin, requireAdmin } from "@/lib/admin/guards";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { getOwnProfile } from "@/lib/account/profile";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { sendAdminInvite } from "@/lib/email/resend";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const INVITE_TTL_DAYS = 7;

export interface InviteResult {
  ok: boolean;
  message: string;
}

function getOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://accqui.com"
  );
}

function hashToken(token: string): string {
  const pepper = process.env.OTP_PEPPER ?? "";
  return createHash("sha256").update(token + pepper).digest("hex");
}

function genToken(): string {
  // 32 bytes → 64-char hex string. Cryptographically random.
  return randomBytes(32).toString("hex");
}

// ─── Create ────────────────────────────────────────────────────────────────

export async function createAdminInviteAction(
  rawEmail: string,
): Promise<InviteResult> {
  const ctx = await requireSuperAdmin();

  const email = (rawEmail ?? "").trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email) || email.length > 254) {
    return { ok: false, message: "Please enter a valid email address." };
  }

  const admin = supabaseAdmin();

  // Reject if this email is already a privileged user — invite is pointless.
  const { data: existingProfile } = await admin
    .from("profiles")
    .select("email, role")
    .eq("email", email)
    .maybeSingle();

  if (existingProfile?.role === "admin" || existingProfile?.role === "super_admin") {
    return {
      ok: false,
      message: `${email} is already an ${existingProfile.role.replace("_", " ")}.`,
    };
  }

  // Revoke any prior pending invite for this email — only one active at a time.
  await admin
    .from("admin_invites")
    .update({ revoked_at: new Date().toISOString(), revoked_by: ctx.userId })
    .eq("email", email)
    .is("accepted_at", null)
    .is("revoked_at", null);

  // Mint a fresh token.
  const token = genToken();
  const token_hash = hashToken(token);
  const expiresAt = new Date(
    Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: row, error: insertErr } = await admin
    .from("admin_invites")
    .insert({
      email,
      role: "admin",
      invited_by: ctx.userId,
      token_hash,
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  if (insertErr || !row) {
    console.error("[admin-invite] insert failed:", insertErr?.message);
    return {
      ok: false,
      message: "Couldn't create the invite. Please try again.",
    };
  }

  // Look up the inviter's display name so the email shows "Ola has invited
  // you…" rather than the raw email address. Falls back to ctx.email if no
  // full_name is set on their profile yet.
  const { data: inviterProfile } = await admin
    .from("profiles")
    .select("full_name")
    .eq("id", ctx.userId)
    .maybeSingle();
  const inviterName =
    inviterProfile?.full_name?.trim() || ctx.email;

  // Send the email.
  try {
    const acceptUrl = `${getOrigin()}/accept-invite/${token}`;
    await sendAdminInvite(email, inviterName, acceptUrl, INVITE_TTL_DAYS);
  } catch (err) {
    console.error("[admin-invite] sendAdminInvite failed:", err);
    // Don't strand a half-committed invite — revoke it so they can retry cleanly.
    await admin
      .from("admin_invites")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", row.id);
    return {
      ok: false,
      message: "We saved the invite but couldn't email it. Please try again.",
    };
  }

  await logAudit({
    action: "admin_invite_create",
    entityType: "admin_invite",
    entityId: row.id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { invited_email: email, role: "admin" },
  });

  revalidatePath("/admin/team");
  revalidatePath("/admin/settings");

  return { ok: true, message: `Invite sent to ${email}.` };
}

// ─── Revoke ────────────────────────────────────────────────────────────────

export async function revokeAdminInviteAction(
  inviteId: string,
): Promise<InviteResult> {
  const ctx = await requireSuperAdmin();

  if (!inviteId || typeof inviteId !== "string") {
    return { ok: false, message: "Bad invite id." };
  }

  const admin = supabaseAdmin();
  const now = new Date().toISOString();

  const { data: existing } = await admin
    .from("admin_invites")
    .select("id, email, accepted_at, revoked_at")
    .eq("id", inviteId)
    .maybeSingle();
  if (!existing) {
    return { ok: false, message: "Invite not found." };
  }
  if (existing.accepted_at) {
    return { ok: false, message: "That invite was already accepted." };
  }
  if (existing.revoked_at) {
    return { ok: false, message: "That invite was already revoked." };
  }

  const { error } = await admin
    .from("admin_invites")
    .update({ revoked_at: now, revoked_by: ctx.userId })
    .eq("id", inviteId);
  if (error) {
    console.error("[admin-invite] revoke failed:", error.message);
    return { ok: false, message: "Couldn't revoke. Please try again." };
  }

  await logAudit({
    action: "admin_invite_revoke",
    entityType: "admin_invite",
    entityId: inviteId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { invited_email: existing.email },
  });

  revalidatePath("/admin/team");
  revalidatePath("/admin/settings");
  return { ok: true, message: "Invite revoked." };
}

// ─── Resend ────────────────────────────────────────────────────────────────

export async function resendAdminInviteAction(
  inviteId: string,
): Promise<InviteResult> {
  const ctx = await requireSuperAdmin();

  const admin = supabaseAdmin();
  const { data: existing } = await admin
    .from("admin_invites")
    .select("id, email, accepted_at, revoked_at")
    .eq("id", inviteId)
    .maybeSingle();
  if (!existing) return { ok: false, message: "Invite not found." };
  if (existing.accepted_at) return { ok: false, message: "Already accepted." };
  if (existing.revoked_at) return { ok: false, message: "Invite was revoked. Create a new one." };

  // Revoke + recreate as the simplest atomic re-issue — fresh token, fresh expiry.
  await admin
    .from("admin_invites")
    .update({ revoked_at: new Date().toISOString(), revoked_by: ctx.userId })
    .eq("id", inviteId);

  // Use createAdminInviteAction to keep all logic in one place.
  return createAdminInviteAction(existing.email);
}

// ─── Accept (invitee) ──────────────────────────────────────────────────────

/**
 * Called from /accept-invite/[token] after the user has signed in (or just
 * signed up). Validates the token, promotes profiles.role to 'admin'.
 *
 * Public action — does NOT require super-admin. But the invitee MUST be
 * signed in AND their email must match the invite's email (case-insensitive).
 */
export async function acceptAdminInviteAction(
  token: string,
): Promise<InviteResult & { redirectTo?: string }> {
  if (!token || typeof token !== "string" || token.length < 16) {
    return { ok: false, message: "Bad invite link." };
  }

  // Must be signed in.
  const current = await currentBrowserIdentity();
  if (!current.ok) {
    return {
      ok: false,
      message: "Sign in or create an account first, then click the invite link again.",
    };
  }
  const ownProfile = await getOwnProfile(current.identity.userId);
  if (!ownProfile.ok) {
    return { ok: false, message: "We couldn't verify your account profile." };
  }
  const userEmail = ownProfile.profile.email.toLowerCase();

  const admin = supabaseAdmin();
  const token_hash = hashToken(token);

  const { data: invite } = await admin
    .from("admin_invites")
    .select("id, email, role, expires_at, accepted_at, revoked_at")
    .eq("token_hash", token_hash)
    .maybeSingle();
  if (!invite) {
    return { ok: false, message: "This invite link isn't recognised." };
  }
  if (invite.accepted_at) {
    return { ok: false, message: "This invite has already been used." };
  }
  if (invite.revoked_at) {
    return { ok: false, message: "This invite was revoked." };
  }
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    return { ok: false, message: "This invite has expired. Ask the super-admin to send a new one." };
  }

  // Email must match — prevent token-pass-around attacks.
  if (invite.email.toLowerCase() !== userEmail) {
    return {
      ok: false,
      message: `This invite is for ${invite.email}. Please sign in with that email.`,
    };
  }

  // Promote. admin_invites.role is constrained to 'admin' at the DB level;
  // the cast narrows it to the profiles.role enum so the update typechecks.
  const { error: promoteErr } = await admin
    .from("profiles")
    .update({ role: invite.role as "admin" })
    .eq("id", current.identity.userId);
  if (promoteErr) {
    console.error("[admin-invite] promote failed:", promoteErr.message);
    return {
      ok: false,
      message: "Couldn't grant admin role. Please contact ola@accqui.com.",
    };
  }

  // Stamp the invite.
  await admin
    .from("admin_invites")
    .update({
      accepted_at: new Date().toISOString(),
      accepted_by: current.identity.userId,
    })
    .eq("id", invite.id);

  await logAudit({
    action: "admin_invite_accept",
    entityType: "admin_invite",
    entityId: invite.id,
    actorId: current.identity.userId,
    actorEmail: userEmail,
    metadata: { role: invite.role },
  });

  revalidatePath("/admin/team");
  revalidatePath("/admin/settings");
  revalidatePath("/admin");

  return {
    ok: true,
    message: "You're now an admin. Welcome.",
    redirectTo: "/admin",
  };
}

// ─── Read helpers (for the /admin/team page) ───────────────────────────────

export interface TeamMemberRow {
  id: string;
  email: string;
  full_name: string | null;
  role: "admin" | "super_admin";
}

export interface InviteRow {
  id: string;
  email: string;
  role: string;
  invited_by_email: string | null;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** Return all admins + super-admins. Any admin or super-admin can call this. */
export async function listTeamAction(): Promise<TeamMemberRow[]> {
  await requireAdmin();
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("profiles")
    .select("id, email, full_name, role")
    .in("role", ["admin", "super_admin"])
    .order("role", { ascending: false }) // super_admin first, then admin
    .order("email");
  return (data ?? []).map((r) => ({
    id: r.id,
    email: r.email,
    full_name: r.full_name,
    // The DB enum can include other tiers; we only show admin/super_admin
    // (filtered above), but TS sees the wider enum — narrow it here.
    role: r.role as "admin" | "super_admin",
  }));
}

/** Return all invites — pending, accepted, expired, revoked. Admin readable. */
export async function listInvitesAction(): Promise<InviteRow[]> {
  await requireAdmin();
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("admin_invites")
    .select(`
      id, email, role, expires_at, accepted_at, revoked_at, created_at,
      invited_by
    `)
    .order("created_at", { ascending: false });
  // Resolve inviter emails in one extra query (fine for the small N here).
  const inviterIds = Array.from(
    new Set((data ?? []).map((r) => r.invited_by).filter((x): x is string => !!x)),
  );
  const inviterMap = new Map<string, string>();
  if (inviterIds.length > 0) {
    const { data: inviters } = await admin
      .from("profiles")
      .select("id, email")
      .in("id", inviterIds);
    for (const i of inviters ?? []) inviterMap.set(i.id, i.email);
  }
  return (data ?? []).map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    invited_by_email: r.invited_by ? inviterMap.get(r.invited_by) ?? null : null,
    expires_at: r.expires_at,
    accepted_at: r.accepted_at,
    revoked_at: r.revoked_at,
    created_at: r.created_at,
  }));
}
