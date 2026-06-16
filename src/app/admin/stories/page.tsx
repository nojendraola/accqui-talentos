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
// Story CONTENT is deliberately read-only: no edit, no delete. Stories are
// testimony — corrections or removals are a deliberate service-role act,
// never a button. The only writes here are the two loop-memory timestamps
// (read_at / replied_at, set once each via actions.ts) — the queue's own
// receipt that the "a person reads every story" promise is being kept.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { StoryOpsControls } from "@/components/admin/StoryOpsControls";
import { markStoryRead } from "./actions";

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
  discovered_after: string | null;
  issues: string[] | null;
  challenged: string | null;
  wished_existed: string | null;
  consent_publish: boolean;
  email: string | null;
  wants_updates: boolean;
  honeypot_tripped: boolean;
  read_at: string | null;
  replied_at: string | null;
  // Founder's working layer (migration 0014).
  themes: string[] | null;
  founder_note: string | null;
  insight_candidate: boolean;
  included_in_edition_id: string | null;
  archived_at: string | null;
}

/** Display status for a story, derived purely from its own fields. The order
 *  mirrors the working life of a story: each later state supersedes the
 *  earlier ones, so we test from most-advanced to least. Pure — no time,
 *  no randomness — so it's stable across renders. */
type StoryStatus =
  | "New"
  | "Read"
  | "Categorised"
  | "Replied"
  | "In an edition"
  | "Archived";

function storyStatus(row: StoryRow): StoryStatus {
  if (row.archived_at) return "Archived";
  if (row.included_in_edition_id) return "In an edition";
  if (row.replied_at) return "Replied";
  if ((row.themes?.length ?? 0) > 0) return "Categorised";
  if (row.read_at) return "Read";
  return "New";
}

const STATUS_TONE: Record<StoryStatus, "gold" | "navy" | "muted"> = {
  New: "gold",
  Read: "navy",
  Categorised: "navy",
  Replied: "navy",
  "In an edition": "gold",
  Archived: "muted",
};

/** A story is awaiting a reply when the writer left an email, hasn't heard
 *  back, and the row hasn't been archived out of the queue. */
function isAwaitingReply(row: StoryRow): boolean {
  return Boolean(row.email) && !row.replied_at && !row.archived_at;
}

function StoryCard({ row, ops = false }: { row: StoryRow; ops?: boolean }) {
  const long = row.story.length > PREVIEW_CHARS;
  // Unread rows carry a quiet gold edge — but only while live in the queue;
  // an archived row shouldn't keep flagging itself as unread debt.
  const unread = !row.read_at && !row.archived_at;
  const status = storyStatus(row);
  return (
    <li
      className={`px-5 py-4 md:px-6 md:py-5 ${
        unread
          ? "border-l-2 border-l-[var(--brand-gold)] bg-[var(--brand-gold)]/[0.04]"
          : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <time
          dateTime={row.created_at}
          className="text-xs font-medium text-[var(--brand-gray-admin)]"
        >
          {dateFmt.format(new Date(row.created_at))}
        </time>
        {ops && <Badge tone={STATUS_TONE[status]}>{status}</Badge>}
        {ops && row.insight_candidate && (
          <Badge tone="gold">Insight candidate</Badge>
        )}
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

      {/* Optional follow-ups, only when answered. discovered_after leads —
          it's the founding-belief question; the reader must never miss it. */}
      {(row.discovered_after || row.challenged || row.wished_existed) && (
        <dl className="mt-3 space-y-2 border-l-2 border-[var(--border)] pl-3 text-sm">
          {row.discovered_after && (
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
                What they only found out after moving in
              </dt>
              <dd className="mt-0.5 whitespace-pre-wrap leading-relaxed text-[var(--brand-ink-admin)]">
                {row.discovered_after}
              </dd>
            </div>
          )}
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

      {/* Loop memory — when this story was read. Set once by the server
          action and never editable after. "Replied" lives in the founder
          controls below (it needs an email to mean anything). */}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[var(--brand-gray-admin)]">
        {row.read_at ? (
          <span>
            Read{" "}
            <time dateTime={row.read_at}>
              {dateFmt.format(new Date(row.read_at))}
            </time>
          </span>
        ) : (
          <form action={markStoryRead}>
            <input type="hidden" name="storyId" value={row.id} />
            <button
              type="submit"
              className="rounded-full border border-[var(--border)] bg-white px-3 py-1 font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40"
            >
              Mark read
            </button>
          </form>
        )}
      </div>

      {/* The founder's working layer — themes, note, insight flag, replied,
          archive. Never shown for spam rows. Edits the founder's operational
          fields only; the story text above stays untouched testimony. */}
      {ops && (
        <StoryOpsControls
          storyId={row.id}
          hasEmail={Boolean(row.email)}
          repliedAt={row.replied_at}
          archivedAt={row.archived_at}
          initialThemes={row.themes ?? []}
          initialNote={row.founder_note ?? ""}
          initialInsightCandidate={row.insight_candidate}
        />
      )}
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
      "id, created_at, ever_rented, city, story, discovered_after, issues, challenged, wished_existed, consent_publish, email, wants_updates, honeypot_tripped, read_at, replied_at, themes, founder_note, insight_candidate, included_in_edition_id, archived_at",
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
          waiting. Reload to retry. If this persists, check
          story_submissions directly in Supabase before assuming it&apos;s
          empty.
        </div>
      </div>
    );
  }

  const rows = (data ?? []) as StoryRow[];
  const real = rows.filter((r) => !r.honeypot_tripped);
  const spam = rows.filter((r) => r.honeypot_tripped);

  // Archived rows drop out of the main queue into a collapsed section.
  const active = real.filter((r) => !r.archived_at);
  const archived = real.filter((r) => r.archived_at);

  const publishable = active.filter((r) => r.consent_publish).length;

  // Honest counts for the header. "Awaiting reply" = left an email, no reply
  // yet, not archived — derived once and reused for the reminder surface.
  const readCount = active.filter((r) => r.read_at).length;
  const unreadCount = active.length - readCount;
  const repliedCount = active.filter((r) => r.replied_at).length;
  const awaitingReply = active.filter(isAwaitingReply);

  // Oldest waiting story, for the reminder line. force-dynamic means this
  // render runs per-request; the purity rule guards client re-renders, which
  // can't happen here (mirrors admin/deletion-requests/page.tsx).
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  // awaitingReply preserves the query's newest-first order, so the last entry
  // is the oldest. Floor of elapsed whole days; 0 reads as "today".
  const oldestWaiting = awaitingReply[awaitingReply.length - 1];
  const oldestWaitingDays = oldestWaiting
    ? Math.floor((now - new Date(oldestWaiting.created_at).getTime()) / MS_PER_DAY)
    : 0;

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
          {active.length === 0
            ? "No stories yet. When someone shares one at /story, it appears here."
            : `${active.length} ${active.length === 1 ? "story" : "stories"} in the queue · ${publishable} cleared for anonymised publication. We promise a person reads every one; this page is that person's queue.`}
        </p>
      </header>

      {/* Honest counts. A failed read never reaches here — the error state
          above returns first — so these are real numbers, not zeros. */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Unread", value: unreadCount },
          { label: "Read", value: readCount },
          { label: "Replied", value: repliedCount },
          { label: "Awaiting reply", value: awaitingReply.length },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
          >
            <p className="text-2xl font-semibold tabular-nums text-[var(--brand-navy)]">
              {stat.value}
            </p>
            <p className="mt-0.5 text-xs font-medium text-[var(--brand-gray-admin)]">
              {stat.label}
            </p>
          </div>
        ))}
      </section>

      {/* Reply reminder — only when someone is actually waiting. No sending,
          no templates: the founder replies from their own inbox; this tracks. */}
      {awaitingReply.length > 0 && (
        <div className="rounded-[var(--radius-card)] border border-[var(--brand-gold)]/40 bg-[var(--brand-gold)]/[0.06] px-5 py-4 text-sm text-[var(--brand-ink-admin)]">
          {awaitingReply.length === 1
            ? `1 renter left an email and is still waiting. ${oldestWaitingDays === 0 ? "They wrote in today" : `The oldest wrote ${oldestWaitingDays} ${oldestWaitingDays === 1 ? "day" : "days"} ago`}.`
            : `${awaitingReply.length} renters left an email and are still waiting. The oldest ${oldestWaitingDays === 0 ? "wrote in today" : `wrote ${oldestWaitingDays} ${oldestWaitingDays === 1 ? "day" : "days"} ago`}.`}{" "}
          Reply from your own inbox; mark each replied below once you have.
        </div>
      )}

      {/* The queue — archived stories are kept out, in the section below. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {active.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            Stories submitted through /story land here, newest first,
            anonymous unless the writer chose to leave an email.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {active.map((row) => (
              <StoryCard key={row.id} row={row} ops />
            ))}
          </ul>
        )}
      </section>

      {/* Archived — collapsed; restored individually from each row's controls. */}
      {archived.length > 0 && (
        <details className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <summary className="cursor-pointer px-6 py-4 text-sm font-medium text-[var(--brand-gray-admin)]">
            Archived ({archived.length}): set aside, kept out of the queue
          </summary>
          <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {archived.map((row) => (
              <StoryCard key={row.id} row={row} ops />
            ))}
          </ul>
        </details>
      )}

      {/* Honeypot catches — collapsed; bots fill the hidden field. No founder
          controls: spam isn't testimony to triage. */}
      {spam.length > 0 && (
        <details className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <summary className="cursor-pointer px-6 py-4 text-sm font-medium text-[var(--brand-gray-admin)]">
            Likely spam ({spam.length}): the hidden honeypot field was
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
