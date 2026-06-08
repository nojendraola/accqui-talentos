// Community Hub home. Authenticated-only (RLS on community_* tables).
// Signed-out visitors see a Mission-branded prompt directing them to sign in.
// Signed-in members see: Announcements, Discussions, and Upcoming Events.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { NewDiscussionForm } from "@/components/community/NewDiscussionForm";
import { PublicNav } from "@/components/marketing/PublicNav";
import { buildMetadata } from "@/lib/seo";

// Phase 6 audit fix: title was "Community — Accqui TalentOS" which the
// root template appended " · Accqui TalentOS" to, producing
// "Community — Accqui TalentOS · Accqui TalentOS" (brand twice). The
// template adds the brand suffix; the page just needs the page name.
export const metadata: Metadata = buildMetadata({
  title: "Community",
  description:
    "The Accqui community: announcements, member discussions, and upcoming events.",
  path: "/community",
});

export const dynamic = "force-dynamic";

function formatDate(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

function formatEventDate(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export default async function CommunityPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── Signed out ─────────────────────────────────────────────────────────
  if (!user) {
    return (
      <div className="dsgn-play">
        <a href="#main" className="play-skip">Skip to content</a>
        <PublicNav />
        <main id="main" className="play-thread">
          <div className="play-thread__container">

            <div className="play-thread__header">
              <span className="play-eyebrow">The community</span>
              <h1 className="play-thread__h1">
                A space for the people building this.
              </h1>
              <p className="play-thread__lede">
                The community is for members only — announcements, open discussions,
                and upcoming events, all in one place. Sign in to join the conversation.
              </p>
            </div>

            <div className="play-card play-card--muted">
              <p style={{ fontSize: "17px", lineHeight: "1.65", marginBottom: "20px" }}>
                Sign in to start a discussion
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
                <Link href="/auth/signin?next=/community" className="play-btn play-btn-primary play-btn--sm">
                  Sign in to continue →
                </Link>
              </div>
              <p style={{ marginTop: "16px", fontSize: "14px", color: "var(--muted)" }}>
                Not a member yet?{" "}
                <Link
                  href="/join/apply"
                  style={{ fontWeight: 700, textDecoration: "underline", textUnderlineOffset: "4px" }}
                >
                  Apply to join Accqui →
                </Link>
              </p>
            </div>

          </div>
        </main>
      </div>
    );
  }

  // ── Fetch community data — RLS allows authenticated reads ──────────────
  const now = new Date().toISOString();

  const [announcementsRes, discussionsRes, eventsRes] = await Promise.all([
    supabase
      .from("community_posts")
      .select("id, title, body, pinned, created_at, author_id")
      .eq("kind", "announcement")
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("community_posts")
      .select("id, title, body, created_at, author_id")
      .eq("kind", "discussion")
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("community_events")
      .select("id, title, description, starts_at, location, url")
      .gte("starts_at", now)
      .order("starts_at", { ascending: true })
      .limit(5),
  ]);

  const announcements = announcementsRes.data ?? [];
  const discussions = discussionsRes.data ?? [];
  const events = eventsRes.data ?? [];

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav signInLabel="Portal" signInHref="/portal" />
      <main id="main" className="play-thread">
        <div className="play-thread__container">

          {/* Header */}
          <div className="play-thread__header">
            <span className="play-eyebrow">The community</span>
            <h1 className="play-thread__h1">
              Hello,{" "}
              <span style={{ fontStyle: "italic" }}>good to see you.</span>
            </h1>
            <p className="play-thread__lede">
              This is where we share news, talk through ideas, and let you know
              what&apos;s happening. Contribute as much or as little as you like.
            </p>
          </div>

          {/* Filter chips — Phase 5 audit fix (WCAG 4.1.2): previously these
              were interactive buttons with aria-pressed values but no onClick
              handlers, so they exposed interactive semantics that did
              nothing. Re-rendered as a non-interactive presentational header
              ("All posts") until real filtering logic is implemented. When
              filtering ships, swap the markup back to buttons + reactive
              aria-pressed via a client component. */}
          <div className="play-thread__filters" role="presentation">
            <span className="play-thread__filter play-thread__filter--active">
              All posts
            </span>
          </div>

          {/* ── Announcements ───────────────────────────────────────────
              Group 8 fix (audit A9 + A11): named landmark via aria-label;
              eyebrow promoted to h2 so the section has a real heading
              under the page h1 ("Hello, X"). */}
          <section aria-label="Announcements" style={{ marginBottom: "40px" }}>
            <h2 className="play-eyebrow">Announcements</h2>
            {announcements.length === 0 ? (
              <div className="play-thread__empty">
                Nothing to announce just yet — check back soon.
              </div>
            ) : (
              <ul className="play-thread__list">
                {announcements.map((post) => (
                  <li key={post.id} className="play-thread__item">
                    <div className="play-thread__item-main">
                      <div className="play-thread__item-meta">
                        <time dateTime={post.created_at ?? undefined}>
                          {formatDate(post.created_at)}
                        </time>
                        {post.pinned && (
                          <span className="play-status play-status--open">Pinned</span>
                        )}
                        {!post.pinned && (
                          <span className="play-status play-status--triaged">Announcement</span>
                        )}
                      </div>
                      {/* Group 8 fix (audit A11): demoted h2→h3 — these
                          items now nest under the Announcements h2. */}
                      <h3 className="play-thread__item-title">{post.title}</h3>
                      {post.body && (
                        <p className="play-thread__item-body">{post.body}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Discussions ──────────────────────────────────────────── */}
          <section aria-label="Discussions" style={{ marginBottom: "40px" }}>
            <h2 className="play-eyebrow">Discussions</h2>

            {discussions.length === 0 ? (
              <div className="play-thread__empty">
                No discussions yet — start one below.
              </div>
            ) : (
              <ul className="play-thread__list" style={{ marginBottom: "28px" }}>
                {discussions.map((post) => (
                  <li key={post.id} className="play-thread__item">
                    <div className="play-thread__item-main">
                      <div className="play-thread__item-meta">
                        <time dateTime={post.created_at ?? undefined}>
                          {formatDate(post.created_at)}
                        </time>
                        <span className="play-status play-status--open">Discussion</span>
                      </div>
                      <h3 className="play-thread__item-title">
                        <Link href={`/community/${post.id}`}>
                          {post.title}
                        </Link>
                      </h3>
                      {post.body && (
                        <p className="play-thread__item-body">{post.body}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Start a discussion form */}
            <div className="play-thread__new">
              <h3 className="play-thread__new-title">Start a discussion</h3>
              <p style={{ fontSize: "15px", color: "var(--muted)", margin: 0 }}>
                Something on your mind? Put it out there. Everyone here is on the
                same side.
              </p>
              <NewDiscussionForm />
            </div>
          </section>

          {/* ── Upcoming events ──────────────────────────────────────── */}
          <section aria-label="Upcoming events" style={{ marginBottom: "40px" }}>
            <h2 className="play-eyebrow">Upcoming events</h2>
            {events.length === 0 ? (
              <div className="play-thread__empty">
                No upcoming events scheduled — we&apos;ll announce them here when
                they&apos;re confirmed.
              </div>
            ) : (
              <ul className="play-thread__list">
                {events.map((event) => (
                  <li key={event.id} className="play-thread__item">
                    <div className="play-thread__item-main">
                      <div className="play-thread__item-meta">
                        {event.starts_at && (
                          <time dateTime={event.starts_at}>
                            {formatEventDate(event.starts_at)}
                          </time>
                        )}
                        <span className="play-status play-status--planned">Event</span>
                      </div>
                      <h3 className="play-thread__item-title">{event.title}</h3>
                      {event.description && (
                        <p className="play-thread__item-body">{event.description}</p>
                      )}
                      <div className="play-thread__item-stats">
                        {event.location && (
                          <span>📍 {event.location}</span>
                        )}
                        {event.url && (
                          <a
                            href={event.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontWeight: 700, textDecoration: "underline", textUnderlineOffset: "4px" }}
                          >
                            More details →
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Footer note */}
          <p style={{ fontSize: "14px", lineHeight: "1.65", color: "var(--muted)", marginTop: "40px" }}>
            Questions or concerns about the community? Write to us at{" "}
            <a
              href="mailto:hello@accqui.com"
              style={{ fontWeight: 700, textDecoration: "underline", textUnderlineOffset: "4px", color: "var(--ink)" }}
            >
              hello@accqui.com
            </a>
            .
          </p>

        </div>
      </main>
    </div>
  );
}
