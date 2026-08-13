// BETA TESTER programme — public route (Mission brand).
//
// Server Component (the Next 15 default). We read the session via the
// cookie-backed server client. If the visitor is signed in AND already has a
// beta_testers row for their email, we show their tester status; otherwise we
// point them at the waitlist on the home page (/#join) — beta access runs
// through the waitlist now, so this page no longer opts new people in
// directly. The bug-report form stays for the existing community.
//
// Reads here go through supabaseServer() (the user's own session). The
// beta_testers table is RLS-protected, so a signed-out visitor sees nothing of
// it — exactly what we want. The status lookup is a belt-and-braces email match
// on top of RLS.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { buildMetadata } from "@/lib/seo";
import type { Database } from "@/lib/supabase/types";
import { BugReportForm } from "@/components/beta/BugReportForm";
import { PublicNav } from "@/components/marketing/PublicNav";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = buildMetadata({
  title: "Beta testers",
  description:
    "Beta access runs through the waitlist, UK-wide. Already on the programme? Report bugs, send feedback, and earn your way from Bronze to Founding Tester.",
  path: "/beta",
});

type BetaLevel = Database["public"]["Enums"]["beta_tester_level"];

// Earned-by-contribution tiers. Order matters: it drives the explainer cards
// and lets us mark the current tester's level.
const LEVELS: {
  level: BetaLevel;
  name: string;
  blurb: string;
  variant: string;
}[] = [
  {
    level: "bronze",
    name: "Bronze",
    blurb:
      "Where everyone starts. You're on the list and you'll get the first build the moment it's ready.",
    variant: "play-join__path--blue",
  },
  {
    level: "silver",
    name: "Silver",
    blurb:
      "For testers who keep showing up: a handful of solid bug reports or a steady trickle of feedback.",
    variant: "play-join__path--coral",
  },
  {
    level: "gold",
    name: "Gold",
    blurb:
      "The sharp eyes. You've found the bugs that mattered and shaped features with your suggestions.",
    variant: "play-join__path--lime",
  },
  {
    level: "founding_tester",
    name: "Founding Tester",
    blurb:
      "Our most trusted few. You were here at the start and it shows. A permanent place in the credits.",
    variant: "",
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

  // Styling note: the directive variants that used to live here as ~15
  // inline style objects (kickerStyle, h1Style, hairlineCardStyle,
  // pathCardStyle, monoNumStyle, …) are now real classes in join.css —
  // .play-join__kicker (mono + dot is the base now), .play-join__h1,
  // .play-card--hairline, .play-join__path--hairline / --current,
  // .play-join__path-num--mono, .play-join__stat-*, .play-badge--mono —
  // so /join and /beta share one vocabulary.

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      {/* Group 8 fix (audit N6): make PublicNav auth-aware. Signed-in
          visitors see Portal → /portal (the destination they actually
          want); signed-out visitors see the default Sign in → /auth/signin.
          Mirrors the community/page.tsx pattern. */}
      <PublicNav
        {...(user
          ? { signInLabel: "Portal", signInHref: "/portal" }
          : {})}
      />
      <main id="main" className="play-join">
        <div className="play-join__hero">

          {/* ── Header ──────────────────────────────────────────────────── */}
          {/* Mono kicker — the 6px blue dot comes from the class ::before. */}
          <div className="play-join__kicker">The beta programme</div>
          <h1 className="play-join__h1">
            The beta runs through{" "}
            <span className="play-join__h1-accent">the waitlist.</span>
          </h1>
          {/* Two paragraphs kept (gap tightened by the standfirst sibling
              rule in join.css): the first routes new renters to the
              waitlist; the second reassures the existing community. */}
          <p className="play-join__standfirst">
            Accqui is being built carefully, in the open, with the people it&apos;s for.
            When there&apos;s something to test, it goes to renters on the waitlist
            first. London before anywhere else.
          </p>
          <p className="play-join__standfirst">
            Already on the programme? Your tester status, the levels and the
            bug-report form are below.
          </p>
          <div className="play-join__cta-row">
            <Link href="/" className="play-btn play-btn-primary">
              Join the waitlist{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
          </div>
        </div>

        {/* ── What testers do ─────────────────────────────────────────── */}
        <div className="play-join__paths">
          <div className="play-join__paths-grid">
            {[
              [
                "Bug reports",
                "When something breaks, you tell us, clearly, with what you were doing. We fix it and you get the credit.",
              ],
              [
                "Honest feedback",
                "What felt slow, confusing, or just wrong? Your read on the rough edges is worth more than any focus group.",
              ],
              [
                "Feature votes",
                "We share what we're weighing up next. You tell us what matters most for real tenancies, not roadmaps.",
              ],
            ].map(([title, body], i) => {
              const num = String(i + 1).padStart(2, "0");
              return (
                <div
                  key={title}
                  className="play-join__path play-join__path--hairline"
                >
                  {/* Mono "01" / "02" / "03" badge with tabular figures —
                      no colour rotation. The mono itself is enough signal. */}
                  <div className="play-join__path-num play-join__path-num--mono">
                    {num}
                  </div>
                  <h3 className="play-join__path-title">{title}</h3>
                  <p className="play-join__path-body">{body}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Tester status (signed in + on the list) OR join form ────── */}
        <div className="play-join__paths">
          {tester ? (
            <section
              className="play-card play-card--hairline"
              aria-label="Your tester status"
            >
              <div className="play-eyebrow">Your tester status</div>
              <p className="play-join__path-title play-join__path-title--lead">
                {LEVEL_COPY[tester.level]}
              </p>
              <p className="play-join__path-body play-join__path-body--lead">
                Thank you for testing. People like you are how this gets
                good before it gets big.
              </p>

              {/* Contribution counts — typed .play-join__stat-* classes
                  (mono labels, tabular-figure values) instead of the old
                  .play-portal__card-* cross-system leak + inline styles. */}
              <div className="play-join__paths-grid play-join__paths-grid--stats">
                {(
                  [
                    ["Bugs found", tester.bugs_found],
                    ["Feedback", tester.feedback_count],
                    ["Suggestions", tester.suggestions],
                  ] as [string, number][]
                ).map(([label, count]) => (
                  <div
                    key={label}
                    className="play-card play-card--hairline play-join__stat"
                  >
                    <div className="play-join__stat-label">{label}</div>
                    <div className="play-join__stat-value">{count}</div>
                  </div>
                ))}
              </div>

              {joinedOn && (
                <p className="play-join__note">
                  On the programme since {joinedOn}.
                </p>
              )}

              <Link href="/feedback" className="play-btn play-btn-primary">
                Suggest a feature{" "}
                <span className="play-btn__arrow" aria-hidden="true">
                  →
                </span>
              </Link>
            </section>
          ) : (
            <section className="play-card play-card--hairline">
              <div className="play-eyebrow">Join the programme</div>
              <h2 className="play-join__path-title play-join__path-title--lead">
                Put your name down.
              </h2>
              <p className="play-join__path-body play-join__path-body--lead">
                Beta access runs through the waitlist, UK-wide. The waitlist
                lives on the home page.
              </p>
              <Link href="/" className="play-btn play-btn-primary">
                Join the waitlist{" "}
                <span className="play-btn__arrow" aria-hidden="true">→</span>
              </Link>
            </section>
          )}
        </div>

        {/* ── Tester levels explainer ─────────────────────────────────── */}
        <div className="play-join__paths">
          <div className="play-eyebrow">The tester levels</div>
          <p className="play-join__path-body play-join__path-body--intro">
            Levels aren&apos;t bought or applied for. They&apos;re earned, by turning
            up and helping. Here&apos;s the climb.
          </p>
          <div className="play-join__paths-grid">
            {LEVELS.map((tier) => {
              const isCurrent = tester?.level === tier.level;
              return (
                <div
                  key={tier.level}
                  className={`play-join__path play-join__path--hairline${
                    isCurrent ? " play-join__path--current" : ""
                  }`}
                >
                  <div className="play-join__path-head">
                    <h3 className="play-join__path-title">{tier.name}</h3>
                    {isCurrent && (
                      <span className="play-badge play-badge--lime play-badge--mono">
                        You
                      </span>
                    )}
                  </div>
                  <p className="play-join__path-body">{tier.blurb}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Bug reporting ───────────────────────────────────────────── */}
        <div className="play-join__paths">
          <section
            className="play-card play-card--hairline"
            aria-labelledby="bug-report-heading"
          >
            <div className="play-eyebrow">Report a bug</div>
            <h2
              id="bug-report-heading"
              className="play-join__path-title play-join__path-title--lead"
            >
              Found something broken?
            </h2>
            <p className="play-join__path-body play-join__path-body--lead">
              Tell us exactly what went wrong. A clear report gets a fast fix, and
              every bug you find earns you credit towards your tester level.
            </p>
            <BugReportForm />
          </section>
        </div>

        <div className="play-join__paths">
          <p className="play-join__footnote">
            Questions about the programme? Write to us at{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>
        </div>

      </main>
    </div>
  );
}
