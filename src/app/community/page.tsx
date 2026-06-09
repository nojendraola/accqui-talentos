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

// Inline 12px location pin — replaces the lone 📍 emoji so the surface
// stays SVG-only. No new deps; sized to align with the mono meta row.
function PinIcon() {
  return (
    <svg
      aria-hidden="true"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M6 1.25c-1.93 0-3.5 1.54-3.5 3.44 0 2.58 3.5 6.06 3.5 6.06s3.5-3.48 3.5-6.06c0-1.9-1.57-3.44-3.5-3.44Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <circle cx="6" cy="4.7" r="1.15" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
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
              <p className="play-thread__cta-lead">
                Sign in to start a discussion
              </p>
              <div className="play-thread__cta-actions">
                <Link href="/auth/signin?next=/community" className="play-btn play-btn-primary play-btn--sm">
                  Sign in to continue
                  <span className="play-btn__arrow" aria-hidden="true">→</span>
                </Link>
              </div>
              <p className="play-thread__cta-foot">
                Not a member yet?{" "}
                <Link href="/join/apply">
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
            <h2 className="play-thread__section-h2">Announcements</h2>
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
            <h2 className="play-thread__section-h2">Discussions</h2>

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
            <h2 className="play-thread__section-h2">Upcoming events</h2>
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
                          <span>
                            <PinIcon /> {event.location}
                          </span>
                        )}
                        {event.url && (
                          <a
                            href={event.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontWeight: 500, textDecoration: "underline", textUnderlineOffset: "4px", color: "var(--blue-ink)" }}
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
          <p className="play-thread__footnote">
            Questions or concerns about the community? Write to us at{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>

        </div>
      </main>
    </div>
  );
}
