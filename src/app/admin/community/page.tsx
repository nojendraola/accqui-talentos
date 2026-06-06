// Admin Community page — post announcements, create events, manage both.
// Navy/Gold admin brand — reads via supabaseServer (RLS admin policies allow
// admins to read everything), renders client components from CommunityComposer
// for the write operations.
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import {
  AnnouncementComposer,
  EventComposer,
  PostDeleteButton,
  EventDeleteButton,
  PinToggleButton,
} from "@/components/admin/CommunityComposer";

export const metadata: Metadata = { title: "Community" };

export const dynamic = "force-dynamic";

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

function formatEventDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export default async function AdminCommunityPage() {
  const supabase = await supabaseServer();

  const [announcementsRes, eventsRes] = await Promise.all([
    supabase
      .from("community_posts")
      .select("id, title, pinned, created_at")
      .eq("kind", "announcement")
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("community_events")
      .select("id, title, starts_at, location")
      .order("starts_at", { ascending: false, nullsFirst: false })
      .limit(50),
  ]);

  const announcements = announcementsRes.data ?? [];
  const events = eventsRes.data ?? [];

  return (
    <div className="space-y-10">
      {/* Page header */}
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Community
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Post announcements and manage upcoming events for the community hub.
        </p>
      </header>

      {/* ── Two-column compose area ────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Announcements composer */}
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <h2 className="text-base font-semibold text-[var(--brand-navy)] mb-1">
            New announcement
          </h2>
          <p className="text-xs text-[var(--brand-gray-admin)] mb-5">
            Broadcast something to all community members. Pin it to keep it
            at the top.
          </p>
          <AnnouncementComposer />
        </section>

        {/* Events composer */}
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <h2 className="text-base font-semibold text-[var(--brand-navy)] mb-1">
            New event
          </h2>
          <p className="text-xs text-[var(--brand-gray-admin)] mb-5">
            Add an upcoming event. It will appear on the community hub for
            all signed-in members until the start time passes.
          </p>
          <EventComposer />
        </section>
      </div>

      {/* ── Existing announcements ─────────────────────────────────────────── */}
      <section>
        <h2 className="text-lg font-semibold text-[var(--brand-navy)] mb-3">
          Announcements
          <span className="ml-2 text-sm font-normal text-[var(--brand-gray-admin)]">
            ({announcements.length})
          </span>
        </h2>
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          {announcements.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-[var(--brand-gray-admin)]">
              No announcements yet.
            </p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                  <th className="px-5 py-3 font-medium">Title</th>
                  <th className="hidden px-4 py-3 font-medium sm:table-cell">
                    Posted
                  </th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {announcements.map((post) => (
                  <tr
                    key={post.id}
                    className="hover:bg-[var(--brand-cream-admin)]/40 transition-colors"
                  >
                    <td className="px-5 py-3.5 font-medium text-[var(--brand-ink-admin)] max-w-xs truncate">
                      {post.title}
                    </td>
                    <td className="hidden px-4 py-3.5 text-xs text-[var(--brand-gray-admin)] sm:table-cell">
                      {formatDate(post.created_at)}
                    </td>
                    <td className="px-4 py-3.5">
                      {post.pinned ? (
                        <span className="inline-block rounded-full bg-[var(--brand-gold)]/20 px-2.5 py-0.5 text-xs font-semibold text-[var(--brand-navy)]">
                          Pinned
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--brand-gray-admin)]">
                          Normal
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <PinToggleButton id={post.id} pinned={post.pinned} />
                        <PostDeleteButton id={post.id} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* ── Existing events ────────────────────────────────────────────────── */}
      <section>
        <h2 className="text-lg font-semibold text-[var(--brand-navy)] mb-3">
          Events
          <span className="ml-2 text-sm font-normal text-[var(--brand-gray-admin)]">
            ({events.length})
          </span>
        </h2>
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          {events.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-[var(--brand-gray-admin)]">
              No events yet.
            </p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                  <th className="px-5 py-3 font-medium">Event</th>
                  <th className="hidden px-4 py-3 font-medium md:table-cell">
                    When
                  </th>
                  <th className="hidden px-4 py-3 font-medium lg:table-cell">
                    Location
                  </th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {events.map((event) => (
                  <tr
                    key={event.id}
                    className="hover:bg-[var(--brand-cream-admin)]/40 transition-colors"
                  >
                    <td className="px-5 py-3.5 font-medium text-[var(--brand-ink-admin)] max-w-xs truncate">
                      {event.title}
                    </td>
                    <td className="hidden px-4 py-3.5 text-xs text-[var(--brand-gray-admin)] md:table-cell">
                      {formatEventDate(event.starts_at)}
                    </td>
                    <td className="hidden px-4 py-3.5 text-xs text-[var(--brand-gray-admin)] lg:table-cell">
                      {event.location ?? "—"}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end">
                        <EventDeleteButton id={event.id} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
