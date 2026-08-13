// /property/join/[token] — redeem a housemate invitation.
//
// ── WHY THE TOKEN IS IN THE PATH AND NOT A QUERY STRING ────────────────────
// It is a credential. Query strings leak through Referer headers, analytics and
// server access logs far more readily than path segments do — and this one
// grants standing at somebody's home. It is never logged here, never echoed
// into the page, and never put in a redirect target.
//
// ── WHAT AN UNAUTHENTICATED VISITOR LEARNS ─────────────────────────────────
// Only whether the link is live. Not the address, not the household, not who
// sent it. Whoever holds this link may not be the person it was sent to — a
// forwarded message, a shared phone, a guessed token — and none of that is
// knowable until they authenticate. An expired, revoked and unknown token look
// identical, so the page is not an oracle.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { peekInvitation } from "@/app/property/invite-actions";
import { AcceptInvitation } from "@/components/property/AcceptInvitation";
import { formatInviteExpiry } from "@/lib/property/invites";
import { PlayShell } from "@/components/ui/play/PlayShell";
import { PlayLinkButton } from "@/components/ui/play/PlayButton";
import { PublicNav } from "@/components/marketing/PublicNav";
import { supabaseServer } from "@/lib/supabase/server";
import { buildMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildMetadata({
  title: "Join your household",
  description: "Accept an invitation to a Move-In Record.",
  path: "/property/join",
  noindex: true, // a credential lives in this URL — never for a search index
});

export default async function JoinPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const invite = await peekInvitation(token);
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();

  return (
    <PlayShell>
      <PublicNav
        {...(user ? { signInLabel: "Portal", signInHref: "/portal" } : {})}
      />
      <div className="mi-hub">
        <header className="mi-hub__head">
          <span className="play-eyebrow">Move-In Record</span>
          <h1 className="mi-hub__h1">Join your household</h1>
        </header>

        {!invite.valid ? (
          <section className="mi-card" aria-labelledby="mi-bad">
            <h2 id="mi-bad" className="mi-card__h2">This link isn&apos;t active</h2>
            <p className="mi-card__body">
              It may have been used already, withdrawn, or simply run out —
              invitations last two weeks. Ask whoever invited you to send a new
              one.
            </p>
          </section>
        ) : !user ? (
          <section className="mi-card" aria-labelledby="mi-signin">
            <h2 id="mi-signin" className="mi-card__h2">Sign in to accept</h2>
            <p className="mi-card__body">
              This invitation works until {formatInviteExpiry(invite.expiresAt)}.
              Sign in or create an account, and we&apos;ll bring you straight
              back here.
            </p>
            {/* The token stays in the `next` path, which is where it already
                is — this adds no new place for it to be seen. */}
            <PlayLinkButton
              href={`/auth/signin?next=${encodeURIComponent(`/property/join/${token}`)}`}
              className="mi-card__cta"
            >
              Sign in to accept
            </PlayLinkButton>
          </section>
        ) : (
          <AcceptInvitation token={token} expiresAt={invite.expiresAt} />
        )}
      </div>
    </PlayShell>
  );
}
