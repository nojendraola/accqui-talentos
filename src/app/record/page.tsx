// /record — the Move-In Record builder (private beta).
//
// Server Component. Three gates, in order:
//   1. Session — signed-out visitors go to sign-in and come straight back.
//   2. Beta access (hasMoveInAccess) — no access gets an honest holding
//      screen pointing at the waitlist, never a 404.
//   3. Data load — v1 is one record per user; no record means the builder
//      opens on the create step.
//
// Reads use the cookie-backed user client, so RLS (owner-only, migration
// 0012) is the boundary — this page can only ever see the visitor's own rows.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { recordReadRepository } from "@/lib/record";
import { RecordBuilder } from "@/components/record/RecordBuilder";
import { Logo } from "@/components/ui/Logo";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Your move-in record",
  description:
    "A room-by-room photo record of your home as you found it. Each photo is timestamped the moment it reaches us.",
  path: "/record",
  noindex: true, // private beta surface — not for search engines
});

// Product images share this source tree, but the Rewards deployment rejects
// /record at the product router before rendering. Keep this excluded Move-In
// surface out of Rewards build-time prerendering so that a GCP-only Rewards
// image never needs Careers/Move-In Supabase configuration.
export const dynamic = "force-dynamic";

export default async function RecordPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=/record");

  let snapshot;
  try {
    snapshot = await recordReadRepository(supabase).getRenterRecord({
      userId: user.id,
    });
  } catch {
    return <LoadFailedScreen />;
  }
  if (!snapshot.allowed) return <HoldingScreen />;

  return (
    <RecordBuilder
      userId={user.id}
      initialRecord={snapshot.record}
      initialRooms={[...snapshot.rooms]}
      initialPhotos={[...snapshot.photos]}
    />
  );
}

// The record row loaded but its rooms/photos didn't. Honest and retryable.
function LoadFailedScreen() {
  return (
    <div className="dsgn-play">
      <div className="play-flow">
        <div className="play-flow__top">
          <div className="play-flow__top-row">
            <div aria-hidden="true" />
            <Logo variant="wordmark" size="sm" href="/" ariaLabel="Accqui home" />
            <div aria-hidden="true" />
          </div>
        </div>
        <main className="play-flow__main">
          <div className="play-flow__col">
            <div className="play-flow__screen play-flow__interstitial">
              <h1 className="play-flow__ix-title">
                We couldn&apos;t load your record just now.
              </h1>
              <p className="play-flow__ix-body">
                Nothing has changed. Your record and photos are as you left
                them. Refresh to try again.
              </p>
              <div className="play-flow__cta-row">
                <Link href="/record" className="play-flow__cta">
                  Try again
                  <span className="play-flow__cta__arrow" aria-hidden="true">
                    →
                  </span>
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

// Signed in, but not on the beta yet. Honest about how the beta works and
// where the door is — the waitlist — and never a dead end.
function HoldingScreen() {
  return (
    <div className="dsgn-play">
      <div className="play-flow">
        <div className="play-flow__top">
          <div className="play-flow__top-row">
            <div aria-hidden="true" />
            <Logo variant="wordmark" size="sm" href="/" ariaLabel="Accqui home" />
            <div aria-hidden="true" />
          </div>
        </div>
        <main className="play-flow__main">
          <div className="play-flow__col">
            <div className="play-flow__screen play-flow__interstitial">
              <div className="play-flow__ix-emoji" aria-hidden="true">
                🏠
              </div>
              <h1 className="play-flow__ix-title">
                The move-in record is in private beta.
              </h1>
              <p className="play-flow__ix-body">
                We&apos;re inviting people from the waitlist a few at a time,
                by email. Joining the waitlist is the way in.
              </p>
              <div className="play-flow__cta-row">
                <Link href="/" className="play-flow__cta">
                  Join the waitlist
                  <span className="play-flow__cta__arrow" aria-hidden="true">
                    →
                  </span>
                </Link>
                <Link href="/" className="play-flow__skip">
                  Back to Accqui
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
