// Waitlist intelligence — internal shape-of-the-waitlist read. Server Component.
//
// This page is for one founder reading in ten seconds: how big is the
// waitlist, where is it growing, which signup surface pulls, and whether
// story-sharing looks at all connected to joining. COUNTS ONLY — it is
// deliberately about shape, not people. It exposes no individual emails;
// everything here is an aggregate. (Admins can already see individual rows
// elsewhere — this surface adds no new disclosure.)
//
// Reads use supabaseAdmin() (service role, bypasses RLS) because these are
// cross-row aggregates; the /admin layout gates the tree and we re-check
// authorizeAdmin() here since the read bypasses RLS.
//
// No charts, no analytics theatre — quiet tables and counts. A failed read
// renders an alert and NEVER a misleading zero.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Waitlist" };

// Always fresh — the 7/30-day windows are derived from the server's clock.
export const dynamic = "force-dynamic";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// How many cities to show before we stop — a founder reads the head, not the
// long tail.
const TOP_CITIES = 15;

const numberFmt = new Intl.NumberFormat("en-GB");

// city/source rows we fetch — the only two dimensions this page groups on,
// plus created_at for the time windows.
interface WaitlistRow {
  city: string | null;
  source: string;
  created_at: string;
}
interface StoryCityRow {
  city: string | null;
  created_at: string;
}

// Null/empty/whitespace city collapses to a single honest bucket rather than
// silently dropping rows or splitting "Leeds" from " Leeds ".
const NOT_GIVEN = "Not given";

/** Case-insensitive, trimmed city key for grouping; empty → "Not given". A
 *  separate display value preserves the first casing we saw so the table
 *  reads naturally ("Leeds", not "leeds"). */
function cityKey(raw: string | null): string {
  const trimmed = (raw ?? "").trim();
  return trimmed === "" ? NOT_GIVEN : trimmed.toLowerCase();
}

// Friendlier labels for the two known signup surfaces; anything else shows
// its raw source value so a new surface can't hide.
const SOURCE_LABELS: Record<string, string> = {
  "signup-hero-talentos": "Hero signup",
  "signup-cta-talentos": "Call-to-action signup",
};

function ErrorState({ detail }: { detail: string }) {
  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Waitlist
        </h1>
      </header>
      <div
        role="alert"
        className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
      >
        <strong>Couldn&apos;t load the waitlist figures.</strong> {detail} The
        numbers below would be misleading, so none are shown. Reload to retry —
        if this persists, check the waitlist table directly in Supabase before
        assuming it&apos;s empty.
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <p className="text-3xl font-semibold tabular-nums text-[var(--brand-navy)]">
        {numberFmt.format(value)}
      </p>
      <p className="mt-1 text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
        {label}
      </p>
    </div>
  );
}

export default async function WaitlistPage() {
  // Belt-and-braces: the /admin layout gates the tree, but this page reads via
  // the service role (no RLS backstop), so verify the admin session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();

  // Compute the windows once from the server's clock. This is a force-dynamic
  // server component rendered per request, so "now" is well-defined and stable
  // for the whole render — the purity rule guards client re-renders, which
  // can't occur here.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const since7 = new Date(now - 7 * MS_PER_DAY).toISOString();
  const since30 = new Date(now - 30 * MS_PER_DAY).toISOString();

  // Two reads: the whole waitlist (city/source/created_at only — no emails),
  // and just the cities + created_at from story_submissions for the coarse
  // signal. Both small tables; we aggregate in JS rather than fan out queries.
  const [waitlistRes, storyRes] = await Promise.all([
    admin.from("waitlist").select("city, source, created_at"),
    admin.from("story_submissions").select("city, created_at"),
  ]);

  if (waitlistRes.error) {
    console.error("admin/waitlist read error:", waitlistRes.error);
    return <ErrorState detail="The waitlist read failed." />;
  }
  if (storyRes.error) {
    // The story signal is one section of the page; if only it fails we still
    // can't honestly show that section, and a half-loaded page is worse than
    // an explicit alert. Fail the whole page rather than imply zero stories.
    console.error("admin/waitlist story read error:", storyRes.error);
    return <ErrorState detail="The story-signal read failed." />;
  }

  const waitlist = (waitlistRes.data ?? []) as WaitlistRow[];
  const stories = (storyRes.data ?? []) as StoryCityRow[];

  const total = waitlist.length;
  const joins7 = waitlist.filter((r) => r.created_at >= since7).length;
  const joins30 = waitlist.filter((r) => r.created_at >= since30).length;

  // TOP CITIES — group case-insensitively, keep all-time and last-30-day counts
  // side by side so growth is visible. We hold a display label (first casing
  // seen) per key so the table reads naturally.
  const cityMap = new Map<
    string,
    { display: string; all: number; last30: number }
  >();
  for (const row of waitlist) {
    const key = cityKey(row.city);
    const display =
      key === NOT_GIVEN ? NOT_GIVEN : (row.city ?? "").trim();
    const entry =
      cityMap.get(key) ?? { display, all: 0, last30: 0 };
    entry.all += 1;
    if (row.created_at >= since30) entry.last30 += 1;
    cityMap.set(key, entry);
  }
  const cities = [...cityMap.values()].sort(
    (a, b) => b.all - a.all || b.last30 - a.last30,
  );
  const topCities = cities.slice(0, TOP_CITIES);
  const remainingCities = cities.length - topCities.length;

  // SOURCE PERFORMANCE — group by raw source, all-time and last-30-day.
  const sourceMap = new Map<string, { all: number; last30: number }>();
  for (const row of waitlist) {
    const key = row.source || "(none)";
    const entry = sourceMap.get(key) ?? { all: 0, last30: 0 };
    entry.all += 1;
    if (row.created_at >= since30) entry.last30 += 1;
    sourceMap.set(key, entry);
  }
  const sources = [...sourceMap.entries()].sort(
    (a, b) => b[1].all - a[1].all,
  );

  // STORY ↔ WAITLIST SIGNAL — count distinct cities present in BOTH tables
  // (same case-insensitive key, excluding the "Not given" bucket which isn't a
  // real place), plus a flat last-30-day stories-vs-joins line. This is a
  // coarse co-occurrence signal, not attribution.
  const waitlistCityKeys = new Set(
    [...cityMap.keys()].filter((k) => k !== NOT_GIVEN),
  );
  const storyCityKeys = new Set(
    stories.map((s) => cityKey(s.city)).filter((k) => k !== NOT_GIVEN),
  );
  let sharedCities = 0;
  for (const k of storyCityKeys) if (waitlistCityKeys.has(k)) sharedCities += 1;
  const stories30 = stories.filter((s) => s.created_at >= since30).length;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Insights
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Waitlist
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {total === 0
            ? "No one on the waitlist yet. When someone joins, the shape of it shows up here."
            : "The shape of the waitlist — counts only, no individual emails. Windows are measured from now."}
        </p>
      </header>

      {/* Headline counts */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="On the waitlist" value={total} />
        <StatCard label="Joined in the last 7 days" value={joins7} />
        <StatCard label="Joined in the last 30 days" value={joins30} />
      </section>

      {/* Top cities */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Top cities
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            All-time count, with the last 30 days beside it so growth is
            visible.
          </p>
        </div>
        {topCities.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            No cities to group yet.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="px-5 py-2.5 font-medium md:px-6">City</th>
                <th className="px-5 py-2.5 text-right font-medium">All time</th>
                <th className="px-5 py-2.5 pr-5 text-right font-medium md:pr-6">
                  Last 30 days
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {topCities.map((c) => (
                <tr key={c.display} className="text-[var(--brand-ink-admin)]">
                  <td className="px-5 py-2.5 md:px-6">
                    {c.display === NOT_GIVEN ? (
                      <span className="text-[var(--brand-gray-admin)]">
                        {NOT_GIVEN}
                      </span>
                    ) : (
                      c.display
                    )}
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums">
                    {numberFmt.format(c.all)}
                  </td>
                  <td className="px-5 py-2.5 pr-5 text-right tabular-nums md:pr-6">
                    {c.last30 > 0 ? (
                      numberFmt.format(c.last30)
                    ) : (
                      <span className="text-[var(--brand-gray-admin)]">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {remainingCities > 0 && (
          <p className="border-t border-[var(--border)] px-5 py-3 text-xs text-[var(--brand-gray-admin)] md:px-6">
            {numberFmt.format(remainingCities)} more{" "}
            {remainingCities === 1 ? "city" : "cities"} below the top{" "}
            {TOP_CITIES}.
          </p>
        )}
      </section>

      {/* Source performance */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Where joins come from
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            Grouped by signup source, all-time and the last 30 days.
          </p>
        </div>
        {sources.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            No joins to attribute to a source yet.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="px-5 py-2.5 font-medium md:px-6">Source</th>
                <th className="px-5 py-2.5 text-right font-medium">All time</th>
                <th className="px-5 py-2.5 pr-5 text-right font-medium md:pr-6">
                  Last 30 days
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {sources.map(([source, counts]) => (
                <tr key={source} className="text-[var(--brand-ink-admin)]">
                  <td className="px-5 py-2.5 md:px-6">
                    {SOURCE_LABELS[source] ?? source}
                    {!SOURCE_LABELS[source] && (
                      <span className="ml-2 text-xs text-[var(--brand-gray-admin)]">
                        {source}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums">
                    {numberFmt.format(counts.all)}
                  </td>
                  <td className="px-5 py-2.5 pr-5 text-right tabular-nums md:pr-6">
                    {counts.last30 > 0 ? (
                      numberFmt.format(counts.last30)
                    ) : (
                      <span className="text-[var(--brand-gray-admin)]">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Story ↔ waitlist signal */}
      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)] md:p-6">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          Story and waitlist overlap
        </h2>
        <p className="mt-3 text-sm text-[var(--brand-ink-admin)]">
          {sharedCities === 0
            ? "No city yet appears in both the stories and the waitlist."
            : `${numberFmt.format(sharedCities)} ${sharedCities === 1 ? "city appears" : "cities appear"} in both the stories and the waitlist.`}
        </p>
        <p className="mt-2 text-sm text-[var(--brand-ink-admin)]">
          Last 30 days — stories: {numberFmt.format(stories30)} · waitlist
          joins: {numberFmt.format(joins30)}.
        </p>
        <p className="mt-3 text-xs leading-relaxed text-[var(--brand-gray-admin)]">
          This is a coarse signal, not attribution. We don&apos;t track whether
          a person who shared a story went on to join — these are two separate
          counts placed side by side. Read them as a hint about whether
          story-sharing and joining move together, nothing more.
        </p>
      </section>
    </div>
  );
}
