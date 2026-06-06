// Community Hub home. Authenticated-only (RLS on community_* tables).
// Signed-out visitors see a Mission-branded prompt directing them to sign in.
// Signed-in members see: Announcements, Discussions, and Upcoming Events.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { NewDiscussionForm } from "@/components/community/NewDiscussionForm";

export const metadata: Metadata = {
  title: "Community — Accqui TalentOS",
  description:
    "The Accqui community: announcements, member discussions, and upcoming events.",
};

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

// ── Eyebrow section label, matching portal/feedback pattern ────────────────
function SectionEyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="text-[11px] font-bold uppercase tracking-[0.22em] flex items-center gap-3 mb-6"
      style={{ color: "var(--brand-rust)" }}
    >
      <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-rust)" }} />
      {children}
    </div>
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
      <main
        className="flex-1 px-6 py-24 md:py-32 max-w-2xl mx-auto w-full"
        style={{ color: "var(--brand-ink)" }}
      >
        <div
          className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-8"
          style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
        >
          The community
        </div>
        <h1
          className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-8"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          A space for the
          <br />
          <span className="italic" style={{ color: "var(--brand-ochre)" }}>
            people building this.
          </span>
        </h1>
        <p className="text-lg leading-relaxed mb-10" style={{ color: "var(--brand-ink)" }}>
          The community is for members only — announcements, open discussions,
          and upcoming events, all in one place. Sign in to join the conversation.
        </p>
        <Link
          href="/portal"
          className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors hover:bg-[var(--brand-rust)]"
          style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
        >
          Sign in to continue →
        </Link>
        <p className="mt-10 text-sm" style={{ color: "var(--brand-gray)" }}>
          Not a member yet?{" "}
          <Link
            href="/join/apply"
            className="underline underline-offset-4 font-semibold"
            style={{ color: "var(--brand-ink)" }}
          >
            Apply to join Accqui →
          </Link>
        </p>
      </main>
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
    <main
      className="min-h-screen"
      style={{ background: "var(--brand-paper)", color: "var(--brand-ink)" }}
    >
      <div className="max-w-3xl mx-auto w-full px-6 py-16 md:py-24">

        {/* Header */}
        <div
          className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-7"
          style={{ background: "var(--brand-ochre)", color: "var(--brand-cream)" }}
        >
          The community
        </div>
        <h1
          className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-6"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          Hello,{" "}
          <span className="italic" style={{ color: "var(--brand-ochre)" }}>
            good to see you.
          </span>
        </h1>
        <p className="text-lg leading-relaxed mb-16 max-w-2xl" style={{ color: "var(--brand-gray)" }}>
          This is where we share news, talk through ideas, and let you know
          what&apos;s happening. Contribute as much or as little as you like.
        </p>

        <div className="space-y-16">

          {/* ── Announcements ─────────────────────────────────────────── */}
          <section>
            <SectionEyebrow>Announcements</SectionEyebrow>
            {announcements.length === 0 ? (
              <p className="text-base" style={{ color: "var(--brand-gray)" }}>
                Nothing to announce just yet — check back soon.
              </p>
            ) : (
              <ul className="flex flex-col gap-4">
                {announcements.map((post) => (
                  <li
                    key={post.id}
                    className="border-2 p-6 md:p-7"
                    style={{
                      borderColor: "var(--brand-ink)",
                      background: post.pinned ? "var(--brand-ink)" : "var(--brand-cream)",
                      color: post.pinned ? "var(--brand-cream)" : "var(--brand-ink)",
                    }}
                  >
                    {post.pinned && (
                      <div
                        className="text-[10px] font-bold uppercase tracking-[0.2em] mb-3"
                        style={{ color: "var(--brand-ochre)" }}
                      >
                        Pinned
                      </div>
                    )}
                    <h2
                      className="text-2xl md:text-3xl leading-tight mb-3"
                      style={{ fontFamily: "var(--font-dm-serif)" }}
                    >
                      {post.title}
                    </h2>
                    {post.body && (
                      <p
                        className="text-base leading-relaxed whitespace-pre-wrap"
                        style={{ color: post.pinned ? "rgba(251,248,239,0.8)" : "var(--brand-gray)" }}
                      >
                        {post.body}
                      </p>
                    )}
                    <p
                      className="mt-4 text-[11px] uppercase tracking-[0.18em]"
                      style={{ color: post.pinned ? "rgba(251,248,239,0.5)" : "var(--brand-gray)" }}
                    >
                      {formatDate(post.created_at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Discussions ──────────────────────────────────────────── */}
          <section>
            <SectionEyebrow>Discussions</SectionEyebrow>

            {discussions.length > 0 && (
              <ul className="flex flex-col gap-px mb-8" style={{ border: "2px solid var(--brand-ink)" }}>
                {discussions.map((post) => (
                  <li key={post.id}>
                    <Link
                      href={`/community/${post.id}`}
                      className="flex items-start justify-between gap-4 p-5 md:p-6 transition-colors hover:bg-[var(--brand-paper-2)]"
                      style={{ background: "var(--brand-cream)", display: "flex" }}
                    >
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-xl leading-tight mb-1.5"
                          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
                        >
                          {post.title}
                        </h3>
                        {post.body && (
                          <p
                            className="text-sm leading-relaxed line-clamp-2"
                            style={{ color: "var(--brand-gray)" }}
                          >
                            {post.body}
                          </p>
                        )}
                        <p
                          className="mt-2 text-[10px] uppercase tracking-[0.18em]"
                          style={{ color: "var(--brand-gray)" }}
                        >
                          {formatDate(post.created_at)}
                        </p>
                      </div>
                      <span
                        className="shrink-0 text-lg mt-1"
                        aria-hidden
                        style={{ color: "var(--brand-rust)" }}
                      >
                        →
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            {/* Start a discussion form */}
            <div
              className="border-2 p-6 md:p-7"
              style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
            >
              <h3
                className="text-2xl md:text-3xl mb-2"
                style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
              >
                Start a discussion
              </h3>
              <p className="text-sm mb-6" style={{ color: "var(--brand-gray)" }}>
                Something on your mind? Put it out there. Everyone here is on the
                same side.
              </p>
              <NewDiscussionForm />
            </div>
          </section>

          {/* ── Upcoming events ──────────────────────────────────────── */}
          <section>
            <SectionEyebrow>Upcoming events</SectionEyebrow>
            {events.length === 0 ? (
              <p className="text-base" style={{ color: "var(--brand-gray)" }}>
                No upcoming events scheduled — we&apos;ll announce them here when
                they&apos;re confirmed.
              </p>
            ) : (
              <ul className="flex flex-col gap-4">
                {events.map((event) => (
                  <li
                    key={event.id}
                    className="border-2 p-6 md:p-7"
                    style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
                  >
                    <p
                      className="text-[11px] font-bold uppercase tracking-[0.2em] mb-2"
                      style={{ color: "var(--brand-rust)" }}
                    >
                      {formatEventDate(event.starts_at)}
                    </p>
                    <h3
                      className="text-2xl md:text-3xl leading-tight mb-2"
                      style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
                    >
                      {event.title}
                    </h3>
                    {event.description && (
                      <p className="text-base leading-relaxed mb-4" style={{ color: "var(--brand-gray)" }}>
                        {event.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-4 mt-3">
                      {event.location && (
                        <span className="text-sm" style={{ color: "var(--brand-gray)" }}>
                          📍 {event.location}
                        </span>
                      )}
                      {event.url && (
                        <a
                          href={event.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-bold uppercase tracking-[0.14em] underline underline-offset-4"
                          style={{ color: "var(--brand-rust)" }}
                        >
                          More details →
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

        </div>

        {/* Footer note */}
        <p className="mt-16 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
          Questions or concerns about the community? Write to us at{" "}
          <a
            href="mailto:hello@accqui.com"
            className="underline underline-offset-4 font-semibold"
            style={{ color: "var(--brand-ink)" }}
          >
            hello@accqui.com
          </a>
          .
        </p>
      </div>
    </main>
  );
}
