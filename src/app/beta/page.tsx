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
import { buildMetadata } from "@/lib/seo";
import type { Database } from "@/lib/supabase/types";
import { JoinForm } from "@/components/beta/JoinForm";
import { BugReportForm } from "@/components/beta/BugReportForm";
import { PublicNav } from "@/components/marketing/PublicNav";

export const metadata: Metadata = buildMetadata({
  title: "Beta testers",
  description:
    "Test what we ship before anyone else. Report bugs, send feedback, vote on features — and earn your way from Bronze to Founding Tester.",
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
      "For testers who keep showing up — a handful of solid bug reports or a steady trickle of feedback.",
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

  // Mono numeric figure style — tabular figures, JetBrains Mono, weight 500.
  // Per directive §6.13: numeric badges 01/02/03 in mono with tabular figures.
  const monoNumStyle: React.CSSProperties = {
    fontFamily: "var(--font-mono)",
    fontFeatureSettings: "var(--num-tabular)",
    fontWeight: 500,
  };

  // Page-level kicker — mono uppercase 11px + 6px blue dot.
  // Per directive §6.13: drop translucent blue background pill in favour of
  // just text + dot, --blue-ink colour.
  const kickerStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--fs-mono-xs)",
    fontWeight: 500,
    letterSpacing: "var(--track-mono)",
    textTransform: "uppercase",
    color: "var(--blue-ink)",
    background: "transparent",
    padding: 0,
    border: 0,
    borderRadius: 0,
  };

  // h1 — capped at --fs-h1 (88px) not --fs-h1-hero. Weight 500 per directive.
  const h1Style: React.CSSProperties = {
    fontFamily: "var(--font-sans)",
    fontSize: "var(--fs-h1)",
    fontWeight: "var(--fw-medium)" as unknown as number,
    letterSpacing: "var(--track-display)",
    lineHeight: "var(--lh-display)",
  };

  // Hairline 14px-radius card override — flat by default.
  const hairlineCardStyle: React.CSSProperties = {
    border: "1px solid var(--line)",
    borderRadius: "var(--r-card)",
    boxShadow: "var(--shadow-flat)",
  };

  // Path card override — hairline 14px radius card, flat default. Numeric
  // badge moves to mono; no blue/coral/lime colour rotation.
  const pathCardStyle: React.CSSProperties = {
    ...hairlineCardStyle,
    background: "var(--card)",
  };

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

          {/* Back to the landing */}
          <Link
            href="/"
            className="play-btn play-btn-ghost play-btn--sm"
            style={{ marginBottom: "var(--space-5)", display: "inline-flex" }}
          >
            ← Back to Accqui
          </Link>

          {/* ── Header ──────────────────────────────────────────────────── */}
          {/* Mono kicker with 6px blue dot — replaces translucent pill. */}
          <div className="play-join__kicker" style={kickerStyle}>
            <span
              aria-hidden="true"
              style={{
                width: "6px",
                height: "6px",
                borderRadius: "999px",
                background: "var(--blue)",
                display: "inline-block",
              }}
            />
            The beta programme
          </div>
          <h1 className="play-join__h1" style={h1Style}>
            Test it before{" "}
            <span className="play-join__h1-accent">anyone else.</span>
          </h1>
          {/* Per directive §6.13: collapse the two paragraphs; if two are
              kept, tighten the gap to --space-3. Kept as two for clarity
              (the second paragraph names the climb mechanic that the
              tier card grid below visualises), tightened gap to --space-3. */}
          <p className="play-join__standfirst">
            Accqui is being built carefully, in the open, with the people it&apos;s for.
            Beta testers get every tool the moment it&apos;s ready — rough edges and
            all — and a direct line to the team building it.
          </p>
          <p className="play-join__standfirst" style={{ marginTop: "var(--space-3)" }}>
            You&apos;ll report the bugs you trip over, tell us what feels off, and vote
            on what we build next. The more you put in, the further you climb — from
            Bronze all the way to Founding Tester.
          </p>
        </div>

        {/* ── What testers do ─────────────────────────────────────────── */}
        <div className="play-join__paths">
          <div className="play-join__paths-grid">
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
            ].map(([title, body], i) => {
              const num = String(i + 1).padStart(2, "0");
              return (
                <div
                  key={title}
                  className="play-join__path"
                  style={pathCardStyle}
                >
                  {/* Mono "01" / "02" / "03" badge with tabular figures —
                      no colour rotation. The mono itself is enough signal. */}
                  <div
                    className="play-join__path-num"
                    style={{
                      ...monoNumStyle,
                      background: "transparent",
                      color: "var(--muted)",
                      fontSize: "var(--fs-mono-sm)",
                      letterSpacing: "var(--track-mono)",
                      textTransform: "uppercase",
                      width: "auto",
                      height: "auto",
                      padding: 0,
                      marginBottom: "var(--space-3)",
                    }}
                  >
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
              className="play-card"
              aria-label="Your tester status"
              style={hairlineCardStyle}
            >
              <div className="play-eyebrow">Your tester status</div>
              <p className="play-join__path-title" style={{ marginBottom: "var(--space-2)" }}>
                {LEVEL_COPY[tester.level]}
              </p>
              <p className="play-join__path-body" style={{ marginBottom: "var(--space-5)" }}>
                Thank you for testing — genuinely. People like you are how this gets
                good before it gets big.
              </p>

              {/* Contribution counts. Phase 3 audit fix: was using
                  .play-portal__card inside a .play-join context (cross-system
                  leak). Replaced with the context-neutral .play-card wrapper
                  while keeping the typed __card-label/__card-value classes
                  for the stat presentation. Numeric values rendered in mono
                  with tabular figures (directive §1.4). */}
              <div className="play-join__paths-grid" style={{ marginBottom: "var(--space-4)" }}>
                {(
                  [
                    ["Bugs found", tester.bugs_found],
                    ["Feedback", tester.feedback_count],
                    ["Suggestions", tester.suggestions],
                  ] as [string, number][]
                ).map(([label, count]) => (
                  <div
                    key={label}
                    className="play-card"
                    style={{ ...hairlineCardStyle, padding: "var(--space-4)" }}
                  >
                    <div
                      className="play-portal__card-label"
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: "var(--fs-mono-xs)",
                        fontWeight: 500,
                        letterSpacing: "var(--track-mono)",
                        textTransform: "uppercase",
                        color: "var(--muted)",
                      }}
                    >
                      {label}
                    </div>
                    <div className="play-portal__card-value" style={monoNumStyle}>
                      {count}
                    </div>
                  </div>
                ))}
              </div>

              {joinedOn && (
                <p
                  style={{
                    fontSize: "var(--fs-body-sm)",
                    color: "var(--muted)",
                    marginBottom: "var(--space-4)",
                  }}
                >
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
            <section className="play-card" style={hairlineCardStyle}>
              <div className="play-eyebrow">Join the programme</div>
              <h2 className="play-join__path-title" style={{ marginBottom: "var(--space-3)" }}>
                Put your name down.
              </h2>
              <p className="play-join__path-body" style={{ marginBottom: "var(--space-5)" }}>
                Opt in below and you&apos;ll start as a Bronze tester. We&apos;ll be in
                touch the moment there&apos;s something to try.
              </p>
              <JoinForm />
            </section>
          )}
        </div>

        {/* ── Tester levels explainer ─────────────────────────────────── */}
        <div className="play-join__paths">
          <div className="play-eyebrow">The tester levels</div>
          <p
            className="play-join__path-body"
            style={{ marginBottom: "var(--space-5)", maxWidth: "56ch" }}
          >
            Levels aren&apos;t bought or applied for — they&apos;re earned, by turning
            up and helping. Here&apos;s the climb.
          </p>
          <div className="play-join__paths-grid">
            {LEVELS.map((tier) => {
              const isCurrent = tester?.level === tier.level;
              return (
                <div
                  key={tier.level}
                  className="play-join__path"
                  style={
                    isCurrent
                      ? {
                          ...pathCardStyle,
                          background: "var(--ink)",
                          borderColor: "var(--ink)",
                        }
                      : pathCardStyle
                  }
                >
                  <div
                    className="flex items-baseline"
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                      gap: "var(--space-3)",
                    }}
                  >
                    <h3
                      className="play-join__path-title"
                      style={isCurrent ? { color: "var(--paper)" } : undefined}
                    >
                      {tier.name}
                    </h3>
                    {isCurrent && (
                      <span
                        className="play-badge play-badge--lime"
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: "10px",
                          fontWeight: 500,
                          letterSpacing: "var(--track-mono)",
                          textTransform: "uppercase",
                          padding: "4px 10px",
                          borderRadius: "var(--r-pill)",
                        }}
                      >
                        You
                      </span>
                    )}
                  </div>
                  <p
                    className="play-join__path-body"
                    style={isCurrent ? { color: "rgba(247, 246, 243, 0.78)" } : undefined}
                  >
                    {tier.blurb}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Bug reporting ───────────────────────────────────────────── */}
        <div className="play-join__paths">
          <section
            className="play-card"
            aria-labelledby="bug-report-heading"
            style={hairlineCardStyle}
          >
            <div className="play-eyebrow">Report a bug</div>
            <h2
              id="bug-report-heading"
              className="play-join__path-title"
              style={{ marginBottom: "var(--space-3)" }}
            >
              Found something broken?
            </h2>
            <p className="play-join__path-body" style={{ marginBottom: "var(--space-5)" }}>
              Tell us exactly what went wrong. A clear report gets a fast fix — and
              every bug you find earns you credit towards your tester level.
            </p>
            <BugReportForm />
          </section>
        </div>

        <div className="play-join__paths">
          <p
            style={{
              fontSize: "var(--fs-body-sm)",
              lineHeight: "var(--lh-body)",
              color: "var(--muted)",
            }}
          >
            Questions about the programme? Write to us at{" "}
            <a
              href="mailto:hello@accqui.com"
              style={{
                color: "var(--blue-ink)",
                textDecoration: "underline",
                textUnderlineOffset: "4px",
                fontWeight: 500,
              }}
            >
              hello@accqui.com
            </a>
            .
          </p>
        </div>

      </main>
    </div>
  );
}
