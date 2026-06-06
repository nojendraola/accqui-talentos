// BETA TESTER programme — public route (Mission brand).
//
// Server Component (the Next 15 default). We read the session via the
// cookie-backed server client. If the visitor is signed in AND already has a
// beta_testers row for their email, we show their tester status; otherwise we
// invite them to opt in via the client JoinForm (which posts to a server
// action — the browser never writes to the table directly).
//
// Reads here go through supabaseServer() (the user's own session). The
// beta_testers table is RLS-protected, so a signed-out visitor sees nothing of
// it — exactly what we want. The status lookup is a belt-and-braces email match
// on top of RLS.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { JoinForm } from "@/components/beta/JoinForm";
import { BugReportForm } from "@/components/beta/BugReportForm";

export const metadata: Metadata = {
  title: "Beta testers",
  description:
    "Test what we ship before anyone else. Report bugs, send feedback, vote on features — and earn your way from Bronze to Founding Tester.",
};

type BetaLevel = Database["public"]["Enums"]["beta_tester_level"];

// Earned-by-contribution tiers. Order matters: it drives the explainer cards
// and lets us mark the current tester's level.
const LEVELS: {
  level: BetaLevel;
  name: string;
  blurb: string;
}[] = [
  {
    level: "bronze",
    name: "Bronze",
    blurb:
      "Where everyone starts. You're on the list and you'll get the first build the moment it's ready.",
  },
  {
    level: "silver",
    name: "Silver",
    blurb:
      "For testers who keep showing up — a handful of solid bug reports or a steady trickle of feedback.",
  },
  {
    level: "gold",
    name: "Gold",
    blurb:
      "The sharp eyes. You've found the bugs that mattered and shaped features with your suggestions.",
  },
  {
    level: "founding_tester",
    name: "Founding Tester",
    blurb:
      "Our most trusted few. You were here at the start and it shows. A permanent place in the credits.",
  },
];

// Warm, human read of each level for the signed-in status card.
const LEVEL_COPY: Record<BetaLevel, string> = {
  bronze: "Bronze tester",
  silver: "Silver tester",
  gold: "Gold tester",
  founding_tester: "Founding tester",
};

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

export default async function BetaPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // If signed in, look for this person's tester row by the email on their
  // session. RLS is the real boundary; the email match keeps it honest.
  let tester:
    | Pick<
        Database["public"]["Tables"]["beta_testers"]["Row"],
        "level" | "bugs_found" | "feedback_count" | "suggestions" | "joined_at"
      >
    | null = null;

  if (user?.email) {
    const { data } = await supabase
      .from("beta_testers")
      .select("level, bugs_found, feedback_count, suggestions, joined_at")
      .eq("email", user.email)
      .maybeSingle();
    tester = data ?? null;
  }

  const joinedOn = formatDate(tester?.joined_at ?? null);

  return (
    <main className="flex-1 px-6 py-20 md:py-28 max-w-3xl mx-auto w-full">
      {/* Back to the landing */}
      <Link
        href="/"
        className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] mb-12 underline-offset-4 hover:underline"
        style={{ color: "var(--brand-gray)" }}
      >
        ← Back to Accqui
      </Link>

      {/* ── Header ──────────────────────────────────────────────────────── */}
      <div
        className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-8"
        style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
      >
        The beta programme
      </div>
      <h1
        className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-8"
        style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
      >
        Test it before
        <br />
        <span className="italic" style={{ color: "var(--brand-rust)" }}>
          anyone else.
        </span>
      </h1>
      <p className="text-lg leading-relaxed mb-6" style={{ color: "var(--brand-ink)" }}>
        Accqui is being built carefully, in the open, with the people it&apos;s for.
        Beta testers get every tool the moment it&apos;s ready — rough edges and
        all — and a direct line to the team building it.
      </p>
      <p className="text-lg leading-relaxed mb-12" style={{ color: "var(--brand-gray)" }}>
        You&apos;ll report the bugs you trip over, tell us what feels off, and vote
        on what we build next. The more you put in, the further you climb — from
        Bronze all the way to Founding Tester.
      </p>

      {/* ── What testers do ─────────────────────────────────────────────── */}
      <div
        className="flex flex-col gap-px mb-16"
        style={{ background: "var(--brand-ink)", border: "2px solid var(--brand-ink)" }}
      >
        {[
          [
            "Bug reports",
            "When something breaks, you tell us — clearly, with what you were doing. We fix it and you get the credit.",
          ],
          [
            "Honest feedback",
            "What felt slow, confusing, or just wrong? Your read on the rough edges is worth more than any focus group.",
          ],
          [
            "Feature votes",
            "We share what we're weighing up next. You tell us what matters most for real tenancies, not roadmaps.",
          ],
        ].map(([title, body]) => (
          <section key={title} className="p-7 md:p-8" style={{ background: "var(--brand-cream)" }}>
            <div
              className="text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
              style={{ color: "var(--brand-rust)" }}
            >
              {title}
            </div>
            <p className="text-base leading-relaxed" style={{ color: "var(--brand-gray)" }}>
              {body}
            </p>
          </section>
        ))}
      </div>

      {/* ── Tester status (signed in + on the list) OR join form ────────── */}
      {tester ? (
        <section
          className="border-2 p-8 md:p-10 mb-16"
          style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
        >
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
            style={{ color: "var(--brand-forest)" }}
          >
            <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-forest)" }} />
            Your tester status
          </div>
          <div
            className="text-3xl md:text-5xl mb-3 leading-[1.02]"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            {LEVEL_COPY[tester.level]}
          </div>
          <p className="text-lg leading-relaxed mb-8" style={{ color: "var(--brand-gray)" }}>
            Thank you for testing — genuinely. People like you are how this gets
            good before it gets big.
          </p>

          {/* Contribution counts */}
          <div
            className="grid grid-cols-3 gap-px mb-8"
            style={{ background: "var(--brand-ink)", border: "2px solid var(--brand-ink)" }}
          >
            {[
              ["Bugs found", tester.bugs_found],
              ["Feedback", tester.feedback_count],
              ["Suggestions", tester.suggestions],
            ].map(([label, count]) => (
              <div key={label} className="px-4 py-6 text-center" style={{ background: "var(--brand-paper)" }}>
                <div
                  className="text-4xl md:text-5xl leading-none mb-2"
                  style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-rust)" }}
                >
                  {count}
                </div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.2em]"
                  style={{ color: "var(--brand-gray)" }}
                >
                  {label}
                </div>
              </div>
            ))}
          </div>

          {joinedOn && (
            <p className="text-sm mb-6" style={{ color: "var(--brand-gray)" }}>
              On the programme since {joinedOn}.
            </p>
          )}

          <Link
            href="/feedback"
            className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors hover:bg-[var(--brand-rust)]"
            style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
          >
            Suggest a feature →
          </Link>
        </section>
      ) : (
        <section
          className="border-2 p-8 md:p-10 mb-16"
          style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
        >
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
            style={{ color: "var(--brand-rust)" }}
          >
            <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-rust)" }} />
            Join the programme
          </div>
          <h2
            className="text-3xl md:text-4xl mb-4 leading-[1.05]"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            Put your name down.
          </h2>
          <p className="text-base leading-relaxed mb-8" style={{ color: "var(--brand-gray)" }}>
            Opt in below and you&apos;ll start as a Bronze tester. We&apos;ll be in
            touch the moment there&apos;s something to try.
          </p>
          <JoinForm />
        </section>
      )}

      {/* ── Tester levels explainer ─────────────────────────────────────── */}
      <div
        className="text-[11px] font-bold uppercase tracking-[0.22em] mb-6 flex items-center gap-3"
        style={{ color: "var(--brand-gray)" }}
      >
        <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-gray)" }} />
        The tester levels
      </div>
      <p className="text-base leading-relaxed mb-8" style={{ color: "var(--brand-gray)" }}>
        Levels aren&apos;t bought or applied for — they&apos;re earned, by turning
        up and helping. Here&apos;s the climb.
      </p>
      <div className="grid sm:grid-cols-2 gap-4 mb-16">
        {LEVELS.map((tier) => {
          const isCurrent = tester?.level === tier.level;
          return (
            <div
              key={tier.level}
              className="border-2 p-6 flex flex-col"
              style={{
                borderColor: "var(--brand-ink)",
                background: isCurrent ? "var(--brand-ink)" : "var(--brand-cream)",
                color: isCurrent ? "var(--brand-cream)" : "var(--brand-ink)",
              }}
            >
              <div className="flex items-baseline justify-between gap-3 mb-3">
                <h3
                  className="text-2xl leading-tight"
                  style={{ fontFamily: "var(--font-dm-serif)" }}
                >
                  {tier.name}
                </h3>
                {isCurrent && (
                  <span
                    className="text-[10px] font-bold uppercase tracking-[0.2em] px-2 py-1"
                    style={{ background: "var(--brand-ochre)", color: "var(--brand-ink)" }}
                  >
                    You
                  </span>
                )}
              </div>
              <p
                className="text-sm leading-relaxed"
                style={{ color: isCurrent ? "rgba(251, 248, 239, 0.78)" : "var(--brand-gray)" }}
              >
                {tier.blurb}
              </p>
            </div>
          );
        })}
      </div>

      {/* ── Bug reporting ───────────────────────────────────────────────── */}
      <section
        className="border-2 p-8 md:p-10"
        style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
        aria-labelledby="bug-report-heading"
      >
        <div
          className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
          style={{ color: "var(--brand-rust)" }}
        >
          <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-rust)" }} />
          Report a bug
        </div>
        <h2
          id="bug-report-heading"
          className="text-3xl md:text-4xl mb-4 leading-[1.05]"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          Found something broken?
        </h2>
        <p className="text-base leading-relaxed mb-8" style={{ color: "var(--brand-gray)" }}>
          Tell us exactly what went wrong. A clear report gets a fast fix — and
          every bug you find earns you credit towards your tester level.
        </p>
        <BugReportForm />
      </section>

      <p className="mt-12 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
        Questions about the programme? Write to us at{" "}
        <a
          href="mailto:hello@accqui.com"
          className="underline underline-offset-4 font-semibold"
          style={{ color: "var(--brand-ink)" }}
        >
          hello@accqui.com
        </a>
        .
      </p>
    </main>
  );
}
