// "What we heard" — the editions index. Server Component.
//
// Lists every edition the founder has started (published and draft), newest
// number first, with a "New edition" action. There is no seeded content: until
// a human creates an edition this page is honestly empty, and until a human
// publishes one nothing reaches the public /heard page.
//
// Reads use supabaseAdmin() (service role, bypasses RLS) so drafts are visible
// to admins; the /admin layout gates the tree and we re-check authorizeAdmin()
// here because this read bypasses RLS.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NewEditionButton } from "@/components/admin/HeardEditor";

export const metadata: Metadata = { title: "What we heard" };

// Always fresh — drafts and publish state change from the editor.
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function StatusPill({ status }: { status: string }) {
  const published = status === "published";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${
        published
          ? "bg-[var(--brand-gold)]/15 text-[var(--brand-navy)] ring-[var(--brand-gold)]/40"
          : "bg-[var(--brand-cream-admin)] text-[var(--brand-gray-admin)] ring-[var(--border)]"
      }`}
    >
      {published ? "Published" : "Draft"}
    </span>
  );
}

export default async function HeardEditionsPage() {
  // Belt-and-braces: the /admin layout gates the tree, but this read uses the
  // service role (no RLS backstop), so verify the admin session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();

  // Newest number first — the most recent edition sits at the top.
  const { data, error } = await admin
    .from("heard_editions")
    .select("id, number, title, status, story_count, published_at, updated_at")
    .order("number", { ascending: false });

  if (error) {
    // A failed read must never masquerade as "no editions yet".
    console.error("admin/heard read error:", error);
    return (
      <div className="space-y-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
            What we heard
          </h1>
        </header>
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
        >
          <strong>Couldn&apos;t load the editions.</strong> The database read
          failed, so this page can&apos;t confirm whether editions exist. Reload
          to retry — if this persists, check heard_editions directly in Supabase
          before assuming it&apos;s empty.
        </div>
      </div>
    );
  }

  const editions = data ?? [];
  const publishedCount = editions.filter((e) => e.status === "published").length;

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
            Insights
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
            What we heard
          </h1>
          <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
            {editions.length === 0
              ? "No editions yet. Start one when the stories have something to say."
              : `${editions.length} ${editions.length === 1 ? "edition" : "editions"} — ${publishedCount} published. Drafts stay private until you publish them.`}
          </p>
        </div>
        <NewEditionButton />
      </header>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {editions.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            An edition is your honest write-up of what renters&apos; stories
            taught us. When you have something true to say, create the first one
            — nothing appears on the public page until you publish it.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {editions.map((e) => (
              <li
                key={e.id}
                className="px-5 py-4 transition-colors hover:bg-[var(--brand-cream-admin)]/50 md:px-6 md:py-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium tabular-nums text-[var(--brand-gray-admin)]">
                        No. {e.number}
                      </span>
                      <Link
                        href={`/admin/heard/${e.id}`}
                        className="font-medium leading-snug text-[var(--brand-navy)] underline-offset-2 hover:underline"
                      >
                        {e.title}
                      </Link>
                      <StatusPill status={e.status} />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--brand-gray-admin)]">
                      {e.status === "published" && e.published_at ? (
                        <span>
                          Published{" "}
                          <time dateTime={e.published_at}>
                            {dateFmt.format(new Date(e.published_at))}
                          </time>
                        </span>
                      ) : (
                        <span>
                          Last edited{" "}
                          <time dateTime={e.updated_at}>
                            {dateFmt.format(new Date(e.updated_at))}
                          </time>
                        </span>
                      )}
                      {e.story_count != null && (
                        <span>
                          Drawn from {e.story_count}{" "}
                          {e.story_count === 1 ? "story" : "stories"}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="sm:shrink-0 sm:pl-6">
                    <Link
                      href={`/admin/heard/${e.id}`}
                      className="inline-flex items-center rounded-full border border-[var(--border)] bg-white px-3 py-1 text-xs font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40"
                    >
                      Edit
                    </Link>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
