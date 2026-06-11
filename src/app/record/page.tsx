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
import { hasMoveInAccess } from "@/lib/record/access";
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

export default async function RecordPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=/record");

  const allowed = await hasMoveInAccess(user.id);
  if (!allowed) return <HoldingScreen />;

  // v1: one record per user. Oldest first in case duplicates ever appear —
  // the original is the canonical one.
  const { data: record } = await supabase
    .from("move_in_records")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const recordId = record?.id;
  const [roomsRes, photosRes] = recordId
    ? await Promise.all([
        supabase
          .from("move_in_rooms")
          .select("*")
          .eq("record_id", recordId)
          .order("position", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("move_in_photos")
          .select("*")
          .eq("record_id", recordId)
          .order("created_at", { ascending: true }),
      ])
    : [null, null];

  // A failed load must be loud — rendering an empty builder over a record
  // that has rooms would look like data loss when nothing has changed.
  if (record && (roomsRes?.error || photosRes?.error)) {
    return <LoadFailedScreen />;
  }

  return (
    <RecordBuilder
      userId={user.id}
      initialRecord={record ?? null}
      initialRooms={roomsRes?.data ?? []}
      initialPhotos={photosRes?.data ?? []}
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
            <Logo variant="lockup" size="sm" href="/" ariaLabel="Accqui — home" />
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
                Nothing has changed — your record and photos are as you left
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
            <Logo variant="lockup" size="sm" href="/" ariaLabel="Accqui — home" />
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
                <Link href="/#join" className="play-flow__cta">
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
