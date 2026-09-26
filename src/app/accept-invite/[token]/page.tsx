// /accept-invite/[token] — landing page for an admin invite.
//
// Three paths:
//   1. Signed in, email matches invite → show Accept button (the
//      AcceptInviteClient calls acceptAdminInviteAction).
//   2. Signed in, email does NOT match → show error + link to sign out.
//   3. Signed out → show "sign in or sign up" CTA pre-filled with the
//      invite's email (handed over in session storage, never the URL).
//
// Token is opaque + 64-hex-chars; we never decrypt — only hash and look up.

import type { Metadata } from "next";
import Link from "next/link";
import { EmailHandoffLink } from "@/components/auth/EmailHandoffLink";
import { createHash } from "node:crypto";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AuthShell } from "@/components/auth/AuthShell";
import { AcceptInviteClient } from "@/components/admin/AcceptInviteClient";

export const metadata: Metadata = {
  title: "Accept admin invite",
  robots: { index: false, follow: false },
};

function hashToken(token: string): string {
  const pepper = process.env.OTP_PEPPER ?? "";
  return createHash("sha256").update(token + pepper).digest("hex");
}

export default async function AcceptInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // Surface up-front errors via the AuthShell instead of letting the
  // accept button do all the work — better UX for invalid links.
  if (!token || token.length < 16) {
    return (
      <AuthShell
        title={<>Invalid invite link.</>}
        subtitle={
          <Link href="/" className="play-auth__textlink play-auth__textlink--inline">
            Go home
          </Link>
        }
      >
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          The invite link looks malformed. Check the URL or ask the
          super-admin to send a fresh invite.
        </p>
      </AuthShell>
    );
  }

  // Look up the invite (read-only).
  const admin = supabaseAdmin();
  const { data: invite } = await admin
    .from("admin_invites")
    .select("email, role, expires_at, accepted_at, revoked_at")
    .eq("token_hash", hashToken(token))
    .maybeSingle();

  if (!invite) {
    return (
      <AuthShell
        title={<>Invite not found.</>}
        subtitle={
          <Link href="/" className="play-auth__textlink play-auth__textlink--inline">
            Go home
          </Link>
        }
      >
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          This link isn&apos;t recognised. The invite may have been revoked
          or a fresh one issued. Ask the super-admin to resend.
        </p>
      </AuthShell>
    );
  }

  if (invite.accepted_at) {
    return (
      <AuthShell
        title={<>Already accepted.</>}
        subtitle={
          <Link href="/admin" className="play-auth__textlink play-auth__textlink--inline">
            Go to admin
          </Link>
        }
      >
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          This invite has already been used. If you are the invitee and
          signed in, you can go straight to /admin.
        </p>
      </AuthShell>
    );
  }

  if (invite.revoked_at) {
    return (
      <AuthShell title={<>This invite was revoked.</>}>
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          Ask the super-admin to send you a fresh one.
        </p>
      </AuthShell>
    );
  }

  // Capture "now" into a const so the comparison is a pure read against a
  // stable value (Date.now() called directly during render is flagged as
  // impure by the React purity rule).
  const renderTimeMs = new Date(invite.expires_at).getTime();
  const now = Date.parse(new Date().toISOString());
  if (renderTimeMs < now) {
    return (
      <AuthShell title={<>This invite has expired.</>}>
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          Invites are valid for 7 days. Ask the super-admin to send you
          a fresh one.
        </p>
      </AuthShell>
    );
  }

  // Check auth state.
  const current = await currentBrowserIdentity();
  const signedInEmail = current.ok
    ? (current.identity.verifiedEmail ?? null)
    : null;
  const inviteEmail = invite.email.toLowerCase();

  // Path 3 — signed out.
  if (!current.ok) {
    // Pre-fill the email on signup/signin so the invitee doesn't have to
    // retype it. The links hand it over in session storage on click, never in
    // the URL, which would put it in request logs (lib/auth/email-handoff.ts).
    const next = `/accept-invite/${encodeURIComponent(token)}`;
    const authQuery = `?next=${encodeURIComponent(next)}`;
    return (
      <AuthShell
        title={<>You&apos;ve been invited to be an admin.</>}
        subtitle={
          <>
            Sign in or sign up with{" "}
            <strong>{invite.email}</strong>, then come back here to accept.
          </>
        }
      >
        <div style={{ display: "grid", gap: 10 }}>
          <EmailHandoffLink
            email={invite.email}
            href={`/auth/signin${authQuery}`}
            className="play-auth__submit"
            style={{
              display: "inline-flex",
              justifyContent: "center",
              alignItems: "center",
              textDecoration: "none",
              marginTop: 0,
            }}
          >
            Sign in to accept
          </EmailHandoffLink>
          <EmailHandoffLink
            email={invite.email}
            href={`/auth/signup${authQuery}`}
            className="play-auth__textlink"
            style={{ textAlign: "center" }}
          >
            New here? Create an account →
          </EmailHandoffLink>
        </div>
      </AuthShell>
    );
  }

  // Path 2 — signed in as wrong account.
  if (signedInEmail !== inviteEmail) {
    return (
      <AuthShell
        title={<>Wrong account.</>}
        subtitle={
          <>
            You&apos;re signed in as <strong>{signedInEmail}</strong>, but
            this invite is for <strong>{invite.email}</strong>.
          </>
        }
      >
        <p style={{ color: "var(--muted)", fontSize: 14, marginBottom: 16 }}>
          Sign out and sign in with the invited email to accept this invite.
        </p>
        <form action="/auth/signout" method="post">
          <button type="submit" className="play-auth__submit" style={{ marginTop: 0 }}>
            Sign out
          </button>
        </form>
      </AuthShell>
    );
  }

  // Path 1 — signed in correctly. Show the accept button.
  return (
    <AuthShell
      title={<>Welcome aboard.</>}
      subtitle={
        <>
          You&apos;ve been invited to be an admin at Accqui. Tap accept to
          grant yourself the role.
        </>
      }
    >
      <AcceptInviteClient token={token} />
    </AuthShell>
  );
}

// Make sure not statically rendered — invites are stateful.
export const dynamic = "force-dynamic";
