// /record/accept/[token] — landing page for a move-in record beta invite.
//
// Mirrors /accept-invite/[token] (the proven admin invite flow):
//   1. Invalid / expired / revoked / already-used → honest copy + mailto.
//   2. Valid, signed out → sign up / sign in CTAs with ?next= back here,
//      pre-filled with the invite's email (handed over in session storage,
//      never the URL).
//   3. Valid, signed in → one-click "Unlock my record" (AcceptInviteClient
//      calls acceptBetaInviteAction, then redirects to /record).
//
// Token is opaque; we never store the plaintext — only hash and look up.
// No role changes anywhere: access to /record IS the accepted invite row.

import type { Metadata } from "next";
import Link from "next/link";
import { EmailHandoffLink } from "@/components/auth/EmailHandoffLink";
import { supabaseServer } from "@/lib/supabase/server";
import { hashBetaInviteToken } from "@/lib/record/access";
import { recordReadRepository } from "@/lib/record";
import { AuthShell } from "@/components/auth/AuthShell";
import { AcceptInviteClient } from "@/components/record/AcceptInviteClient";

export const metadata: Metadata = {
  title: "Unlock your move-in record",
  robots: { index: false, follow: false },
};

const CONTACT = "hello@accqui.com";

function ContactLink() {
  return (
    <a
      href={`mailto:${CONTACT}`}
      className="play-auth__textlink play-auth__textlink--inline"
    >
      {CONTACT}
    </a>
  );
}

export default async function AcceptBetaInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // Malformed link — fail before touching the database.
  if (!token || token.length < 16) {
    return (
      <AuthShell
        title={<>We don&apos;t recognise this link.</>}
        subtitle={
          <Link href="/" className="play-auth__textlink play-auth__textlink--inline">
            Go home
          </Link>
        }
      >
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          The link looks incomplete. Check it copied over in full, or email{" "}
          <ContactLink /> and we&apos;ll sort it out.
        </p>
      </AuthShell>
    );
  }

  const supabase = await supabaseServer();
  let invite = null;
  try {
    invite = await recordReadRepository(supabase).getInvitationByTokenHash(
      hashBetaInviteToken(token),
    );
  } catch {
    invite = null;
  }

  if (!invite) {
    return (
      <AuthShell
        title={<>We don&apos;t recognise this link.</>}
        subtitle={
          <Link href="/" className="play-auth__textlink play-auth__textlink--inline">
            Go home
          </Link>
        }
      >
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          Check the link copied over in full, or email <ContactLink /> and
          we&apos;ll sort it out.
        </p>
      </AuthShell>
    );
  }

  // Auth state — needed for the accepted branch and both valid branches.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Already accepted. By this user → friendly shortcut to the record
  // (matches acceptBetaInvite's idempotency). By anyone else → honest no.
  if (invite.acceptedAt) {
    if (user && invite.acceptedBy === user.id) {
      return (
        <AuthShell
          title={<>You&apos;re already in.</>}
          subtitle={<>This invite has been accepted by this account.</>}
        >
          <Link
            href="/record"
            className="play-btn play-btn-primary play-auth__submit"
            style={{
              display: "inline-flex",
              justifyContent: "center",
              alignItems: "center",
              textDecoration: "none",
              marginTop: 0,
            }}
          >
            Go to my record
          </Link>
        </AuthShell>
      );
    }

    if (!user) {
      return (
        <AuthShell title={<>This invite has already been used.</>}>
          <div style={{ display: "grid", gap: 10 }}>
            <p style={{ color: "var(--muted)", fontSize: 14, margin: 0 }}>
              If that was you, sign in and your record will be there.
            </p>
            <EmailHandoffLink
              email={invite.email}
              href={`/auth/signin?next=${encodeURIComponent("/record")}`}
              className="play-btn play-btn-primary play-auth__submit"
              style={{
                display: "inline-flex",
                justifyContent: "center",
                alignItems: "center",
                textDecoration: "none",
                marginTop: 0,
              }}
            >
              Sign in
            </EmailHandoffLink>
            <p style={{ color: "var(--muted)", fontSize: 14, margin: 0 }}>
              If it wasn&apos;t you, email <ContactLink /> and we&apos;ll look
              into it.
            </p>
          </div>
        </AuthShell>
      );
    }

    return (
      <AuthShell title={<>This invite has already been used.</>}>
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          It was accepted from a different account to the one you&apos;re
          signed in with. If that doesn&apos;t sound right, email{" "}
          <ContactLink /> and we&apos;ll look into it.
        </p>
      </AuthShell>
    );
  }

  if (invite.revokedAt) {
    return (
      <AuthShell title={<>This invite is no longer active.</>}>
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          If you weren&apos;t expecting that, email <ContactLink /> and
          we&apos;ll look into it.
        </p>
      </AuthShell>
    );
  }

  // Capture "now" into a const so the comparison reads a stable value
  // (Date.now() called directly during render is flagged as impure).
  const expiresAtMs = new Date(invite.expiresAt).getTime();
  const now = Date.parse(new Date().toISOString());
  if (expiresAtMs < now) {
    const expiredOn = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Europe/London",
    }).format(new Date(invite.expiresAt));
    return (
      <AuthShell title={<>This invite link has expired.</>}>
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          This link stopped working on {expiredOn}. Email <ContactLink /> and
          we&apos;ll send you a fresh one.
        </p>
      </AuthShell>
    );
  }

  // Valid, signed out — sign up / sign in, then come back here.
  if (!user) {
    const next = `/record/accept/${encodeURIComponent(token)}`;
    const authQuery = `?next=${encodeURIComponent(next)}`;
    return (
      <AuthShell
        title={<>You&apos;re one of the first in London.</>}
        subtitle={
          <>
            Sign up or sign in with <strong>{invite.email}</strong> to unlock
            your move-in record.
          </>
        }
      >
        <div style={{ display: "grid", gap: 10 }}>
          <p style={{ color: "var(--muted)", fontSize: 14, margin: 0 }}>
            Your record is where you keep photos of your new place from day
            one. Photos you add are timestamped the moment they reach us.
          </p>
          <EmailHandoffLink
            email={invite.email}
            href={`/auth/signup${authQuery}`}
            className="play-btn play-btn-primary play-auth__submit"
            style={{
              display: "inline-flex",
              justifyContent: "center",
              alignItems: "center",
              textDecoration: "none",
              marginTop: 0,
            }}
          >
            Create my account
          </EmailHandoffLink>
          <EmailHandoffLink
            email={invite.email}
            href={`/auth/signin${authQuery}`}
            className="play-auth__textlink"
            style={{ textAlign: "center" }}
          >
            Already have an account? Sign in →
          </EmailHandoffLink>
        </div>
      </AuthShell>
    );
  }

  // Valid, signed in — one click and the record is theirs.
  return (
    <AuthShell
      title={<>You&apos;re one of the first in London.</>}
      subtitle={
        <>
          You&apos;re signed in as <strong>{user.email}</strong>. One tap
          below and your record is yours.
        </>
      }
    >
      <AcceptInviteClient token={token} />
    </AuthShell>
  );
}

// Never statically rendered — invites are stateful.
export const dynamic = "force-dynamic";
