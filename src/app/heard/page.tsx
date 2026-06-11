import type { Metadata } from "next";
import Link from "next/link";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";
import { supabaseAdmin } from "@/lib/supabase/admin";

// /heard — the public face of the listening loop. The footer links here as
// "What we heard", so this page must answer that title honestly. When no
// edition is published, the honest answer is unchanged from before: the loop
// exists, the first stories are being read, and the first write-up isn't
// published yet. The moment a human publishes a real edition, it appears here.
//
// Doctrine (same as src/lib/legal.ts real-facts slots): NO fabricated
// insights, NO placeholder editions, NO implied cadence. Editions are written
// and published by a person — this page only renders what they chose to make
// public, never scaffolds anything in advance.

export const metadata: Metadata = buildMetadata({
  title: "What we heard",
  description:
    "How renters' stories become public learning: a person reads every story, and what we learn is published here. The first edition will be drawn from the first stories renters share.",
  path: "/heard",
});

// Always fresh — an edition can be published or unpublished at any time.
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

interface EditionRow {
  id: string;
  number: number;
  title: string;
  story_count: number | null;
  published_at: string | null;
  what_renters_told_us: string | null;
  what_surprised_us: string | null;
  recurring_themes: string | null;
  what_changed_thinking: string | null;
  what_next: string | null;
}

// One labelled section, only rendered when the founder wrote something in it.
function EditionSection({ heading, body }: { heading: string; body: string | null }) {
  if (!body || !body.trim()) return null;
  return (
    <section>
      <h3>{heading}</h3>
      <p style={{ whiteSpace: "pre-wrap" }}>{body}</p>
    </section>
  );
}

// The shared page shell — PublicNav + the play prose article wrapper. Every
// state (editions, empty, error) renders inside this so the chrome is identical.
function HeardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main">
        <article className="play-prose">{children}</article>
      </main>
    </div>
  );
}

// The honest "nothing published yet" state — preserved verbatim from the
// original static page so the empty answer reads exactly as it always has.
function EmptyState() {
  return (
    <>
      <header className="play-prose__header">
        <p className="play-prose__lede">From the stories renters tell us</p>
        <h1 className="play-prose__h1">What we heard.</h1>
      </header>

      <p>
        We&apos;re building Accqui by listening first, and this page is
        where the listening shows. When renters tell us what happened to
        them, what we learn from it belongs back with renters — not in a
        private document.
      </p>

      <h2>How it works</h2>
      <ul>
        <li>
          You tell us what renting has been like for you — anonymously if
          you want.
        </li>
        <li>A person reads it. Every story, properly.</li>
        <li>
          What we learn is published here, in plain words — patterns,
          never names, never anything that could identify a person or a
          home.
        </li>
        <li>People who asked to be kept in the loop hear first.</li>
      </ul>

      <h2>What&apos;s here today</h2>
      <p>
        Nothing yet — and we&apos;d rather tell you that than dress this
        page up. The first edition will be drawn from the first stories
        renters share, and when it&apos;s ready it will appear here. We
        won&apos;t promise a date, because we don&apos;t know one.
      </p>
      <p>
        One more thing worth saying plainly: nothing appears here without
        the writer&apos;s permission. Sharing a story and agreeing to be
        quoted are separate choices, and we keep them separate.
      </p>

      <h2>Add what you know</h2>
      <p>
        If you&apos;ve rented, you know things we need to know — the
        things you only found out after you&apos;d signed. It takes a few
        minutes. No account, no name needed.
      </p>
      <p>
        <Link href="/story">Share your renting story →</Link>
      </p>

      <footer className="play-prose__meta">
        A person reads every story ·{" "}
        <a href="mailto:hello@accqui.com">hello@accqui.com</a>
      </footer>
    </>
  );
}

export default async function HeardPage() {
  const admin = supabaseAdmin();

  // Published editions only, newest number first. Reads via the service role:
  // RLS already restricts the public to published rows, and this server read is
  // deliberately narrowed to status = published so a policy slip can never leak
  // a draft.
  const { data, error } = await admin
    .from("heard_editions")
    .select(
      "id, number, title, story_count, published_at, what_renters_told_us, what_surprised_us, recurring_themes, what_changed_thinking, what_next",
    )
    .eq("status", "published")
    .order("number", { ascending: false });

  if (error) {
    // An honest error — never a fake-empty page that would imply we've learned
    // nothing when really the read just failed.
    console.error("/heard read error:", error);
    return (
      <HeardShell>
        <header className="play-prose__header">
          <p className="play-prose__lede">From the stories renters tell us</p>
          <h1 className="play-prose__h1">What we heard.</h1>
        </header>
        <p>
          We couldn&apos;t load this page just now — something on our end, not
          yours. Please try again in a moment. If it keeps happening, write to{" "}
          <a href="mailto:hello@accqui.com">hello@accqui.com</a> and we&apos;ll
          sort it.
        </p>
      </HeardShell>
    );
  }

  const editions = (data ?? []) as EditionRow[];

  if (editions.length === 0) {
    return (
      <HeardShell>
        <EmptyState />
      </HeardShell>
    );
  }

  return (
    <HeardShell>
      <header className="play-prose__header">
        <p className="play-prose__lede">From the stories renters tell us</p>
        <h1 className="play-prose__h1">What we heard.</h1>
      </header>

      <p>
        Renters tell us what renting has been like for them. A person reads
        every story, and what we learn is written up here — in plain words,
        patterns only, never names.
      </p>

      {editions.map((edition) => (
        <article key={edition.id} className="play-prose__edition">
          <header>
            <h2>
              Edition {edition.number}: {edition.title}
            </h2>
            <p className="play-prose__meta">
              {edition.published_at && (
                <time dateTime={edition.published_at}>
                  {dateFmt.format(new Date(edition.published_at))}
                </time>
              )}
              {edition.story_count != null && (
                <>
                  {edition.published_at ? " · " : ""}
                  Drawn from {edition.story_count}{" "}
                  {edition.story_count === 1 ? "story" : "stories"} renters
                  shared
                </>
              )}
            </p>
          </header>

          <EditionSection
            heading="What renters told us"
            body={edition.what_renters_told_us}
          />
          <EditionSection
            heading="What surprised us"
            body={edition.what_surprised_us}
          />
          <EditionSection
            heading="Themes appearing repeatedly"
            body={edition.recurring_themes}
          />
          <EditionSection
            heading="What changed our thinking"
            body={edition.what_changed_thinking}
          />
          <EditionSection
            heading="What we're doing next"
            body={edition.what_next}
          />
        </article>
      ))}

      <h2>Add what you know</h2>
      <p>
        If you&apos;ve rented, you know things we need to know — the things you
        only found out after you&apos;d signed. It takes a few minutes. No
        account, no name needed.
      </p>
      <p>
        <Link href="/story">Share your renting story →</Link>
      </p>

      <footer className="play-prose__meta">
        A person reads every story ·{" "}
        <a href="mailto:hello@accqui.com">hello@accqui.com</a>
      </footer>
    </HeardShell>
  );
}
