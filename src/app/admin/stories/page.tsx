// Renting stories — the /story submissions queue. Server Component.
//
// The public story flow and the story-thanks email both promise that
// "a person reads every story". This page is where that promise is kept —
// without it the only reading surface is Supabase Studio.
//
// Reads use supabaseAdmin() (service role) because the admin-select RLS
// policy covers Studio sessions, not this server-side read; the /admin
// layout gates the tree and we re-check authorizeAdmin() since the read
// bypasses RLS.
//
// Deliberately READ-ONLY: no edit, no delete. Stories are testimony —
// corrections or removals are a deliberate service-role act, never a button.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Stories" };

// Always fresh — this page is the "every story gets read" guarantee.
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

// Mirrors EVER_RENTED_VALUES in src/app/story/actions.ts — the action drops
// anything outside this set, so unknown values can only mean schema drift
// (rendered raw rather than hidden).
const EVER_RENTED_LABELS: Record<string, string> = {
  previously: "Rented previously",
  currently: "Renting now",
  no: "Never rented",
};

/** Stories longer than this collapse behind a read-more <details>. */
const PREVIEW_CHARS = 320;

function Badge({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "gold" | "navy" | "muted";
}) {
  const tones = {
    gold: "bg-[var(--brand-gold)]/15 text-[var(--brand-navy)] ring-[var(--brand-gold)]/40",
    navy: "bg-[var(--brand-navy)]/8 text-[var(--brand-navy)] ring-[var(--brand-navy)]/20",
    muted:
      "bg-[var(--brand-cream-admin)] text-[var(--brand-gray-admin)] ring-[var(--border)]",
  } as const;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

interface StoryRow {
  id: string;
  created_at: string;
  ever_rented: string | null;
  city: string | null;
  story: string;
  issues: string[] | null;
  challenged: string | null;
  wished_existed: string | null;
  consent_publish: boolean;
  email: string | null;
  wants_updates: boolean;
  honeypot_tripped: boolean;
}

function StoryCard({ row }: { row: StoryRow }) {
  const long = row.story.length > PREVIEW_CHARS;
  return (
    <li className="px-5 py-4 md:px-6 md:py-5">
      <div className="flex flex-wrap items-center gap-2">
        <time
          dateTime={row.created_at}
          className="text-xs font-medium text-[var(--brand-gray-admin)]"
        >
          {dateFmt.format(new Date(row.created_at))}
        </time>
        {row.ever_rented && (
          <Badge tone="navy">
            {EVER_RENTED_LABELS[row.ever_rented] ?? row.ever_rented}
          </Badge>
        )}
        {row.city && <Badge tone="navy">{row.city}</Badge>}
        {row.consent_publish && <Badge tone="gold">OK to publish</Badge>}
        {row.wants_updates && <Badge tone="gold">Wants the insights</Badge>}
      </div>

      {/* The story itself — long ones collapse so the queue stays scannable. */}
      {long ? (
        <details className="group mt-3">
          <summary className="cursor-pointer text-sm leading-relaxed text-[var(--brand-ink-admin)] [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">
              {row.story.slice(0, PREVIEW_CHARS).trimEnd()}…{" "}
              <span className="font-medium text-[var(--brand-navy)] underline underline-offset-2">
                Read the whole story
              </span>
            </span>
            <span className="hidden group-open:inline whitespace-pre-wrap">
              {row.story}
            </span>
          </summary>
        </details>
      ) : (
        <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-ink-admin)]">
          {row.story}
        </p>
      )}

      {/* Optional follow-ups, only when answered. */}
      {(row.challenged || row.wished_existed) && (
        <dl className="mt-3 space-y-2 border-l-2 border-[var(--border)] pl-3 text-sm">
          {row.challenged && (
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
                Did they challenge it?
              </dt>
              <dd className="mt-0.5 whitespace-pre-wrap leading-relaxed text-[var(--brand-ink-admin)]">
                {row.challenged}
              </dd>
            </div>
          )}
          {row.wished_existed && (
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
                What should exist?
              </dt>
              <dd className="mt-0.5 whitespace-pre-wrap leading-relaxed text-[var(--brand-ink-admin)]">
                {row.wished_existed}
              </dd>
            </div>
          )}
        </dl>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[var(--brand-gray-admin)]">
        {(row.issues ?? []).map((issue) => (
          <Badge key={issue} tone="muted">
            {issue}
          </Badge>
        ))}
        {row.email && (
          <a
            href={`mailto:${row.email}`}
            className="max-w-[240px] truncate underline underline-offset-2 hover:text-[var(--brand-navy)]"
          >
            {row.email}
          </a>
        )}
      </div>
    </li>
  );
}

export default async function StoriesPage() {
  // Belt-and-braces: the /admin layout gates the tree, but this page reads
  // via the service role (no RLS backstop), so verify the session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();

  // Newest first — reading the queue top-down keeps the promise current.
  const { data, error } = await admin
    .from("story_submissions")
    .select(
      "id, created_at, ever_rented, city, story, issues, challenged, wished_existed, consent_publish, email, wants_updates, honeypot_tripped",
    )
    .order("created_at", { ascending: false });

  if (error) {
    // A failed read must never masquerade as an empty queue — this page IS
    // the "a person reads every story" mechanism.
    console.error("admin/stories read error:", error);
    return (
      <div className="space-y-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
            Stories
          </h1>
        </header>
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
        >
          <strong>Couldn&apos;t load the stories queue.</strong> The database
          read failed, so this page can&apos;t confirm whether stories are
          waiting. Reload to retry — if this persists, check
          story_submissions directly in Supabase before assuming it&apos;s
          empty.
        </div>
      </div>
    );
  }

  const rows = (data ?? []) as StoryRow[];
  const real = rows.filter((r) => !r.honeypot_tripped);
  const spam = rows.filter((r) => r.honeypot_tripped);
  const publishable = real.filter((r) => r.consent_publish).length;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Insights
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Stories
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {real.length === 0
            ? "No stories yet. When someone shares one at /story, it appears here."
            : `${real.length} ${real.length === 1 ? "story" : "stories"} — ${publishable} cleared for anonymised publication. We promise a person reads every one; this page is that person's queue.`}
        </p>
      </header>

      {/* The queue */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {real.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            Stories submitted through /story land here, newest first —
            anonymous unless the writer chose to leave an email.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {real.map((row) => (
              <StoryCard key={row.id} row={row} />
            ))}
          </ul>
        )}
      </section>

      {/* Honeypot catches — collapsed; bots fill the hidden field. */}
      {spam.length > 0 && (
        <details className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <summary className="cursor-pointer px-6 py-4 text-sm font-medium text-[var(--brand-gray-admin)]">
            Likely spam ({spam.length}) — the hidden honeypot field was
            filled
          </summary>
          <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {spam.map((row) => (
              <StoryCard key={row.id} row={row} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
