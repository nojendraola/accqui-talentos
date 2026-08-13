import Link from "next/link";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";
import { ROLE_CATEGORIES } from "@/lib/constants/roles";

// Careers hub: the single front door for the candidate side of hiring:
// apply, sign in, check status. Pure marketing/IA copy, so ISR every hour
// is more than fresh enough.
export const revalidate = 3600;

export const metadata: Metadata = buildMetadata({
  title: "Open roles",
  description:
    "Help build the tools UK renting deserves. See where you could fit across product, engineering, design, content and more, start your application, or sign in to check where it stands.",
  path: "/join",
});

// Shared inline token styles for the card interiors. We reuse the real
// play-card primitive for surfaces and, following the feedback page pattern,
// style the headings and text with CSS var() tokens inline (there is no
// dedicated class for these particular headings).
const cardTitleStyle: CSSProperties = {
  fontFamily: "var(--font-display)",
  fontSize: "var(--fs-h3)",
  fontWeight: "var(--fw-semibold)",
  letterSpacing: "var(--track-tight)",
  lineHeight: "var(--lh-tight)",
  color: "var(--ink)",
  margin: 0,
};
const roleListStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
};
const roleItemStyle: CSSProperties = {
  fontSize: "var(--fs-body-sm)",
  lineHeight: "var(--lh-body)",
  color: "var(--muted)",
};
const signinBodyStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--fs-body)",
  lineHeight: "var(--lh-body)",
  color: "var(--muted)",
};

export default function CareersPage() {
  // Breadth without per-role routing: show every category except the
  // catch-all "other" bucket (it only holds the free-text option).
  const categories = ROLE_CATEGORIES.filter((c) => c.id !== "other");

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main" className="play-join">

        {/* HERO */}
        <div className="play-join__hero">
          <div className="play-join__kicker">Open roles · Building across the UK · 2026</div>
          <h1 className="play-join__h1">
            Build the tools{" "}
            <span className="play-join__h1-accent">renting deserves.</span>
          </h1>
          <p className="play-join__standfirst">
            Eleven million people rent privately in the UK, and the tools they
            deserve don&apos;t exist yet. We&apos;re building them from London,
            and we&apos;re hiring the people who&apos;ll build alongside us.
            Every role here exists to make renting fairer.
          </p>
          <div className="play-join__cta-row">
            <Link href="/join/apply" className="play-btn play-btn-primary">
              Start your application{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
            {/* Fast path for the common case: an applicant coming back. The
                fuller account home lives in the #signin section below. */}
            <Link href="/auth/signin?next=/portal" className="play-btn play-btn-ghost">
              Sign in
            </Link>
          </div>
          {/* Reverse door: renters land here from search and socials looking
              for the product. Route them to the waitlist before the roles
              copy pulls them the wrong way. */}
          <p className="play-join__standfirst play-join__footnote">
            Renting, and here for the product?{" "}
            <Link href="/">You want the waitlist →</Link>
          </p>
        </div>

        {/* WHERE YOU COULD FIT: roles showcase. Breadth, not per-role pages. */}
        <section className="play-join__roles">
          <div className="play-join__roles-head">
            <div className="play-eyebrow">Where you could fit</div>
            <h2 className="play-join__roles-h2">
              Room to build, across the whole thing.
            </h2>
            <p className="play-join__roles-lede">
              We hire across product, engineering, design, content, community,
              research, partnerships and legal, full-time and as internships.
              Not sure which one is you? Say so in your application and
              we&apos;ll help you find the right seat.
            </p>
          </div>
          {/* Existing responsive grid (3 → 2 → 1) carrying play-card surfaces. */}
          <div className="play-join__role-grid">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="play-card"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-3)",
                }}
              >
                <h3 style={cardTitleStyle}>{cat.label}</h3>
                <ul style={roleListStyle}>
                  {cat.roles.map((role) => (
                    <li key={role.id} style={roleItemStyle}>
                      {role.label}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* SIGN IN: the account home. Deep-linkable via /join#signin.
            scrollMarginTop keeps the heading clear of the sticky PublicNav. */}
        <section
          id="signin"
          className="play-join__roles"
          style={{ scrollMarginTop: "var(--space-6)" }}
        >
          <div className="play-join__roles-head">
            <div className="play-eyebrow">Your account</div>
            <h2 className="play-join__roles-h2">Already part of this?</h2>
            <p className="play-join__roles-lede">
              Sign in to check your application, or jump back into your
              workspace.
            </p>
          </div>
          <div className="play-join__paths-grid">
            {/* Applicant path, the prominent one. */}
            <div
              className="play-card"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
                alignItems: "flex-start",
              }}
            >
              <h3 style={cardTitleStyle}>Already applied?</h3>
              <p style={signinBodyStyle}>
                Pick up right where you left off and check where your
                application stands.
              </p>
              <Link
                href="/auth/signin?next=/portal"
                className="play-btn play-btn-primary"
              >
                Sign in to check your application{" "}
                <span className="play-btn__arrow" aria-hidden="true">→</span>
              </Link>
            </div>
            {/* Team path, quieter ghost treatment. */}
            <div
              className="play-card"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
                alignItems: "flex-start",
              }}
            >
              <h3 style={cardTitleStyle}>On the Accqui team?</h3>
              <p style={signinBodyStyle}>
                Head through to the admin workspace.
              </p>
              <Link
                href="/auth/signin?next=/admin"
                className="play-btn play-btn-ghost"
              >
                Team sign in{" "}
                <span className="play-btn__arrow" aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        </section>

        {/* WHAT HAPPENS NEXT: deliberately modest and true at deploy: a person
            reads every application, and the timeline is days, not hours. No
            response-time promises beyond that. */}
        <div className="play-join__paths">
          <div className="play-eyebrow">What happens next</div>
          <div className="play-join__paths-grid">
            {[
              [
                "You submit",
                "One question at a time, auto-saved as you go. Send it when it's done.",
              ],
              [
                "A person reads it",
                "Properly. Which takes days, not hours.",
              ],
              [
                "You get an answer",
                "Whatever it is. Silence isn't a status here.",
              ],
            ].map(([title, body], i) => {
              const num = String(i + 1).padStart(2, "0");
              return (
                <div
                  key={title}
                  className="play-join__path play-join__path--hairline"
                >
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

        {/* CLOSING CTA */}
        <div className="play-join__hero play-join__hero--center">
          <h2 className="play-join__roles-h2">Ready?</h2>
          <div className="play-join__cta-row play-join__cta-row--center">
            <Link href="/join/apply" className="play-btn play-btn-primary">
              Start your application{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
          </div>
          <p className="play-join__meta">
            One question at a time · 25 to 35 minutes done properly · auto-saved,
            so you can leave and come back
          </p>
        </div>

      </main>
    </div>
  );
}
