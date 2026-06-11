// Edition editor — Server Component. Loads one edition and hands it to the
// HeardEditor client component (the five labelled sections + meta, save /
// publish / unpublish). Below the editor it surfaces the pool of
// insight_candidate stories the founder can draw from, read-only, each with a
// control to file it under an edition (setEditionForStory).
//
// Reads use supabaseAdmin() (service role): admins legitimately read story
// CONTENT here to decide what feeds an edition. The /admin layout gates the
// tree and we re-check authorizeAdmin() because this read bypasses RLS.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { HeardEditor, CandidateStoryFiler } from "@/components/admin/HeardEditor";
import { getOptInCount } from "../actions";

export const metadata: Metadata = { title: "Edition" };

// Always fresh — content, publish state, and the candidate pool all change.
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Long candidate stories collapse behind a read-more <details>. */
const PREVIEW_CHARS = 280;

interface CandidateRow {
  id: string;
  created_at: string;
  city: string | null;
  story: string;
  consent_publish: boolean;
  included_in_edition_id: string | null;
}

export default async function EditionEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // Belt-and-braces: the read uses the service role (no RLS backstop).
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();

  const { data: edition, error: editionErr } = await admin
    .from("heard_editions")
    .select(
      "id, number, title, status, story_count, published_at, updated_at, what_renters_told_us, what_surprised_us, recurring_themes, what_changed_thinking, what_next",
    )
    .eq("id", id)
    .maybeSingle();

  if (editionErr) {
    console.error("admin/heard/[id] read error:", editionErr);
    return (
      <div className="space-y-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
            Edition
          </h1>
        </header>
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
        >
          <strong>Couldn&apos;t load this edition.</strong> The database read
          failed. Reload to retry — if this persists, check heard_editions
          directly in Supabase before assuming it&apos;s gone.
        </div>
      </div>
    );
  }

  if (!edition) notFound();

  // The candidate pool: stories a human has flagged as insight_candidate. We
  // read CONTENT here on purpose — it's how the founder decides what an edition
  // is drawn from. A failed read shows an error, never a fake-empty pool.
  const { data: candidates, error: poolErr } = await admin
    .from("story_submissions")
    .select(
      "id, created_at, city, story, consent_publish, included_in_edition_id",
    )
    .eq("insight_candidate", true)
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  const pool = (candidates ?? []) as CandidateRow[];

  // Size of the opt-in audience — drives the send confirm copy.
  const optInCount = await getOptInCount();

  return (
    <div className="space-y-10">
      <div>
        <Link
          href="/admin/heard"
          className="text-xs font-medium text-[var(--brand-gray-admin)] underline-offset-2 hover:text-[var(--brand-navy)] hover:underline"
        >
          ← All editions
        </Link>
      </div>

      <HeardEditor
        id={edition.id}
        number={edition.number}
        status={edition.status}
        publishedAt={edition.published_at}
        optInCount={optInCount}
        initial={{
          title: edition.title,
          story_count: edition.story_count,
          what_renters_told_us: edition.what_renters_told_us ?? "",
          what_surprised_us: edition.what_surprised_us ?? "",
          recurring_themes: edition.recurring_themes ?? "",
          what_changed_thinking: edition.what_changed_thinking ?? "",
          what_next: edition.what_next ?? "",
        }}
      />

      {/* The candidate pool — read-only stories to draw from. */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[var(--brand-navy)]">
            Stories to draw from
          </h2>
          <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
            Stories a person flagged as worth drawing on. Read them, then file
            the ones that fed this edition. Filing changes nothing in the story
            itself — it only records what shaped your write-up.
          </p>
        </div>

        {poolErr ? (
          <div
            role="alert"
            className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
          >
            <strong>Couldn&apos;t load the candidate stories.</strong> The read
            failed — check story_submissions in Supabase rather than assuming
            the pool is empty.
          </div>
        ) : pool.length === 0 ? (
          <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)] shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
            No stories have been flagged as candidates yet. Flag the ones worth
            drawing on from the stories queue, and they&apos;ll appear here.
          </div>
        ) : (
          <ul className="space-y-3">
            {pool.map((row) => {
              const long = row.story.length > PREVIEW_CHARS;
              const filedHere = row.included_in_edition_id === edition.id;
              const filedElsewhere =
                row.included_in_edition_id != null && !filedHere;
              return (
                <li
                  key={row.id}
                  className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--brand-gray-admin)]">
                    <time dateTime={row.created_at} className="font-medium">
                      {dateFmt.format(new Date(row.created_at))}
                    </time>
                    {row.city && (
                      <span className="inline-flex items-center rounded-full bg-[var(--brand-navy)]/8 px-2.5 py-0.5 font-medium text-[var(--brand-navy)] ring-1 ring-inset ring-[var(--brand-navy)]/20">
                        {row.city}
                      </span>
                    )}
                    {row.consent_publish && (
                      <span className="inline-flex items-center rounded-full bg-[var(--brand-gold)]/15 px-2.5 py-0.5 font-medium text-[var(--brand-navy)] ring-1 ring-inset ring-[var(--brand-gold)]/40">
                        OK to publish
                      </span>
                    )}
                    {filedHere && (
                      <span className="inline-flex items-center rounded-full bg-[var(--brand-gold)]/15 px-2.5 py-0.5 font-medium text-[var(--brand-navy)] ring-1 ring-inset ring-[var(--brand-gold)]/40">
                        Filed under this edition
                      </span>
                    )}
                    {filedElsewhere && (
                      <span className="inline-flex items-center rounded-full bg-[var(--brand-cream-admin)] px-2.5 py-0.5 font-medium text-[var(--brand-gray-admin)] ring-1 ring-inset ring-[var(--border)]">
                        Filed under another edition
                      </span>
                    )}
                  </div>

                  {long ? (
                    <details className="group mt-3">
                      <summary className="cursor-pointer text-sm leading-relaxed text-[var(--brand-ink-admin)] [&::-webkit-details-marker]:hidden">
                        <span className="group-open:hidden">
                          {row.story.slice(0, PREVIEW_CHARS).trimEnd()}…{" "}
                          <span className="font-medium text-[var(--brand-navy)] underline underline-offset-2">
                            Read the whole story
                          </span>
                        </span>
                        <span className="hidden whitespace-pre-wrap group-open:inline">
                          {row.story}
                        </span>
                      </summary>
                    </details>
                  ) : (
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-ink-admin)]">
                      {row.story}
                    </p>
                  )}

                  <div className="mt-4">
                    <CandidateStoryFiler
                      storyId={row.id}
                      editionId={edition.id}
                      filedHere={filedHere}
                      filedElsewhere={filedElsewhere}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
