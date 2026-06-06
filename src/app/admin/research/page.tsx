// Research — the renter intelligence view. Server Component.
//
// Reads research_responses via supabaseServer() (RLS admin-read via is_admin()
// is the guard; the /admin layout has already verified the caller is an admin)
// and presents, per problem category: a count, a share-of-total bar, and the
// latest few real answers as anonymised example quotes.
//
// Privacy: we deliberately never select or render applicant identity. Only the
// answer text and the date are shown. This is the same anonymity promise made
// to renters in the application copy ("We anonymise everything we publish").
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import {
  RESEARCH_CATEGORY_LABELS,
  researchCategoryLabel,
} from "@/lib/admin/research-categories";

export const metadata: Metadata = { title: "Research" };

// How many example quotes to surface per category.
const QUOTES_PER_CATEGORY = 3;

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const numberFmt = new Intl.NumberFormat("en-GB");

type CategoryGroup = {
  category: string;
  count: number;
  quotes: { id: string; answer: string; created_at: string }[];
};

export default async function ResearchPage() {
  const supabase = await supabaseServer();

  // Pull only what we need — note the absence of applicant_id: the view is
  // anonymous by construction. Newest first so the first N per category are the
  // latest answers. Volumes are small, so grouping in JS is fine.
  const { data } = await supabase
    .from("research_responses")
    .select("id, category, answer, created_at")
    .order("created_at", { ascending: false });

  const rows = data ?? [];

  // Group by category, counting all and keeping the latest few non-empty
  // answers as example quotes.
  const groups = new Map<string, CategoryGroup>();
  for (const row of rows) {
    let group = groups.get(row.category);
    if (!group) {
      group = { category: row.category, count: 0, quotes: [] };
      groups.set(row.category, group);
    }
    group.count += 1;
    const answer = row.answer?.trim();
    if (answer && group.quotes.length < QUOTES_PER_CATEGORY) {
      group.quotes.push({ id: row.id, answer, created_at: row.created_at });
    }
  }

  const ordered = [...groups.values()].sort((a, b) => b.count - a.count);
  const total = rows.length;
  const max = ordered.length > 0 ? ordered[0].count : 0;
  const topLabel = ordered.length > 0 ? researchCategoryLabel(ordered[0].category) : null;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Renter intelligence
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Research
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {total === 0
            ? "No research responses yet."
            : `${numberFmt.format(total)} ${total === 1 ? "response" : "responses"} from renters${
                topLabel ? `, led by ${topLabel.toLowerCase()}` : ""
              }. Quotes are anonymised — we show the words and the date, never who said them.`}
        </p>
      </header>

      {ordered.length === 0 ? (
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <p className="text-sm text-[var(--brand-gray-admin)]">
            Research responses will appear here as renters complete the
            application. Each problem area will show a count and a few of the
            latest answers in renters&rsquo; own words.
          </p>
        </section>
      ) : (
        <div className="space-y-5">
          {ordered.map((group) => {
            const pct = max > 0 ? Math.round((group.count / max) * 100) : 0;
            const share = total > 0 ? Math.round((group.count / total) * 100) : 0;
            return (
              <section
                key={group.category}
                className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
                    {RESEARCH_CATEGORY_LABELS[group.category] ?? group.category}
                  </h2>
                  <span className="shrink-0 text-xs text-[var(--brand-gray-admin)]">
                    <span className="font-semibold tabular-nums text-[var(--brand-navy)]">
                      {numberFmt.format(group.count)}
                    </span>{" "}
                    {group.count === 1 ? "response" : "responses"} · {share}%
                  </span>
                </div>

                {/* Share-of-volume bar. */}
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--brand-navy)]/5"
                  role="presentation"
                >
                  <div
                    className="h-full rounded-full bg-[var(--brand-gold)]"
                    style={{ width: `${Math.max(pct, 4)}%` }}
                  />
                </div>

                {/* Anonymised example quotes — answer text + date only. */}
                {group.quotes.length === 0 ? (
                  <p className="mt-4 text-sm text-[var(--brand-gray-admin)]">
                    Counted, but no written detail to quote here.
                  </p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {group.quotes.map((quote) => (
                      <li
                        key={quote.id}
                        className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/50 p-4"
                      >
                        <blockquote className="text-sm leading-relaxed text-[var(--brand-ink-admin)]">
                          &ldquo;{quote.answer}&rdquo;
                        </blockquote>
                        <p className="mt-2 text-xs text-[var(--brand-gray-admin)]">
                          Anonymous renter ·{" "}
                          {dateFmt.format(new Date(quote.created_at))}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
