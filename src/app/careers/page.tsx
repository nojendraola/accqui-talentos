import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import {
  buildMetadata,
  jsonLd,
  jobPostingLD,
  breadcrumbLD,
} from "@/lib/seo";
import {
  ROLES,
  VALUES,
  BENEFITS,
  HIRING_STEPS,
  EMPLOYMENT_LABEL,
  type Role,
} from "./content";

// A public, static, SEO-first page. It reads no session and no database, so it
// prerenders and caches cleanly — exactly what a careers page wants for Google
// Jobs indexing. Anything dynamic (a signed-in "Portal" nav) would force this
// off the static path for no real gain, so we deliberately keep it static.
//
// /careers is the single careers hub. The old /join hub (also titled "Open
// roles") is retired to a redirect here, so there is exactly one careers page.
// Every "Apply" funnels straight into the application wizard at /join/apply —
// the proper path, skipping the retired hub. There is no second listing.
export const revalidate = 3600;

export const metadata: Metadata = buildMetadata({
  title: "Careers",
  description:
    "Help build a fairer deal for renters in Britain. We're a London-first team building renter reviews and Move-In evidence — carefully, honestly, and privacy-first. See open roles.",
  path: "/careers",
});

// The application wizard. Every apply CTA lands on the proper wizard path
// (not the retired /join hub, which now redirects back to /careers).
const APPLY_HREF = "/join/apply";
// Returning applicants sign in here to check where their application stands.
const SIGNIN_HREF = "/auth/signin?next=/portal";

// Roles grouped by team, preserving declared order within each group.
function groupByTeam(roles: Role[]): [string, Role[]][] {
  const groups = new Map<string, Role[]>();
  for (const role of roles) {
    const list = groups.get(role.team) ?? [];
    list.push(role);
    groups.set(role.team, list);
  }
  return [...groups.entries()];
}

export default function CareersPage() {
  const grouped = groupByTeam(ROLES);

  // JSON-LD: one JobPosting per open role (Google Jobs) + a breadcrumb trail.
  const jobLd = ROLES.map((role) =>
    jobPostingLD({
      title: role.title,
      description: role.summary,
      datePosted: role.postedOn,
      validThrough: role.closesOn,
      employmentType: role.employmentType,
      remoteUk: role.remoteUk,
    }),
  );
  const crumbs = breadcrumbLD([
    ["Home", "/"],
    ["Careers", "/careers"],
  ]);

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">
        Skip to content
      </a>
      <PublicNav />

      {/* Structured data — Google Jobs + breadcrumb rich results. */}
      {jobLd.map((ld, i) => (
        <script
          key={ROLES[i].slug}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(ld) }}
        />
      ))}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(crumbs) }}
      />

      <main id="main" className="play-careers">
        {/* ── Hero ──────────────────────────────────────────────────────── */}
        <header className="play-join">
          <div className="play-join__hero">
            <div className="play-join__kicker">Careers at Accqui</div>
            <h1 className="play-join__h1">
              Renting in Britain is broken.{" "}
              <span className="play-join__h1-accent">Help us fix it.</span>
            </h1>
            <p className="play-join__standfirst">
              We&apos;re a small London team building the tools that put renters on
              a fairer footing — honest reviews of landlords and homes, and
              Move-In evidence that holds up when it matters. We build slowly,
              carefully, and in the open. If that&apos;s your kind of work, we&apos;d
              love to meet you.
            </p>
            <div className="play-join__cta-row">
              <a href="#open-roles" className="play-btn play-btn-primary">
                See open roles{" "}
                <span className="play-btn__arrow" aria-hidden="true">
                  ↓
                </span>
              </a>
              <a href="#life" className="play-btn play-btn-ghost">
                Why Accqui
              </a>
            </div>
          </div>
        </header>

        {/* ── Values ────────────────────────────────────────────────────── */}
        <section
          id="life"
          className="play-careers__section"
          aria-labelledby="values-heading"
        >
          <div className="play-eyebrow">What we believe</div>
          <h2 id="values-heading" className="play-h2">
            How we work.
          </h2>
          <p className="play-careers__lead">
            Four beliefs that decide what we build and how we treat the people we
            build it for.
          </p>
          <div className="play-join__paths-grid" style={{ marginTop: "28px" }}>
            {VALUES.map((value, i) => (
              <div
                key={value.title}
                className="play-join__path play-join__path--hairline"
              >
                <div className="play-join__path-num play-join__path-num--mono">
                  {String(i + 1).padStart(2, "0")}
                </div>
                <h3 className="play-join__path-title">{value.title}</h3>
                <p className="play-join__path-body">{value.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── Benefits ──────────────────────────────────────────────────── */}
        <section
          className="play-careers__section"
          aria-labelledby="benefits-heading"
        >
          <div className="play-eyebrow">The offer</div>
          <h2 id="benefits-heading" className="play-h2">
            What you get.
          </h2>
          <p className="play-careers__lead">
            Founding-team terms, and the room and support to do the best work of
            your career.
          </p>
          <div className="play-join__paths-grid" style={{ marginTop: "28px" }}>
            {BENEFITS.map((benefit) => (
              <div
                key={benefit.title}
                className="play-join__path play-join__path--hairline"
              >
                <h3 className="play-join__path-title">{benefit.title}</h3>
                <p className="play-join__path-body">{benefit.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── Open roles ────────────────────────────────────────────────── */}
        <section
          id="open-roles"
          className="play-careers__section"
          aria-labelledby="roles-heading"
        >
          <div className="play-eyebrow">Open roles</div>
          <h2 id="roles-heading" className="play-h2">
            {ROLES.length > 0 ? "Come build with us." : "No open roles right now."}
          </h2>
          <p className="play-careers__lead">
            {ROLES.length > 0
              ? "Every role is a real one, open today. Don't see an exact fit? Send a general application — we read them all."
              : "We're not actively hiring at the moment, but we always want to hear from exceptional people. Introduce yourself and we'll be in touch when something opens."}
          </p>

          <div style={{ marginTop: "28px" }}>
            {grouped.map(([team, roles]) => (
              <div key={team} className="play-careers__group">
                <p className="play-careers__group-title">{team}</p>
                <ul className="play-careers__roles">
                  {roles.map((role) => (
                    <li key={role.slug}>
                      <Link
                        href={APPLY_HREF}
                        id={role.slug}
                        className="play-careers__role"
                        aria-label={`Apply for ${role.title}`}
                      >
                        <span className="play-careers__role-main">
                          <span className="play-careers__role-title">
                            {role.title}
                          </span>
                          <span className="play-careers__role-summary">
                            {role.summary}
                          </span>
                          <span className="play-careers__role-meta">
                            <span className="play-badge play-badge--blue">
                              <span
                                className="play-badge__dot"
                                aria-hidden="true"
                              />
                              {EMPLOYMENT_LABEL[role.employmentType]}
                            </span>
                            <span className="play-badge play-badge--muted">
                              {role.location}
                            </span>
                            {role.remoteUk && (
                              <span className="play-badge play-badge--lime">
                                Remote-friendly (UK)
                              </span>
                            )}
                          </span>
                        </span>
                        <span
                          className="play-careers__role-arrow"
                          aria-hidden="true"
                        >
                          →
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* ── How we hire ───────────────────────────────────────────────── */}
        <section
          className="play-careers__section"
          aria-labelledby="hiring-heading"
        >
          <div className="play-eyebrow">The process</div>
          <h2 id="hiring-heading" className="play-h2">
            How we hire.
          </h2>
          <p className="play-careers__lead">
            Respectful of your time, honest at every step, and never a stack of
            unpaid take-homes. Usually about two weeks, start to offer.
          </p>
          <ol className="play-timeline" style={{ marginTop: "24px" }}>
            {HIRING_STEPS.map((step) => (
              <li key={step.title} className="play-timeline__item">
                <span className="play-timeline__num" aria-hidden="true">
                  {HIRING_STEPS.indexOf(step) + 1}
                </span>
                <div>
                  <p className="play-timeline__when">{step.when}</p>
                  <p className="play-timeline__title">{step.title}</p>
                  <p className="play-timeline__body">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* ── Equal opportunity ─────────────────────────────────────────── */}
        <section
          className="play-careers__section play-careers__section--prose"
          aria-labelledby="eeo-heading"
        >
          <div className="play-eyebrow">Belonging</div>
          <h2 id="eeo-heading" className="play-h2">
            Everyone&apos;s welcome here.
          </h2>
          <div className="play-card play-card--hairline play-careers__eeo">
            <p>
              Accqui is an equal-opportunity employer. We celebrate difference and
              we&apos;re committed to a team that reflects the renters we serve. We
              welcome applications regardless of race, colour, religion, gender,
              gender identity or expression, sexual orientation, national origin,
              disability, age, or any other protected characteristic.
            </p>
            <p>
              We build for people at a stressful moment in their lives, and a team
              that has lived different versions of that builds better. If you need
              any adjustment to the process to do your best — at any stage — just
              tell us at{" "}
              <a href="mailto:careers@accqui.com">careers@accqui.com</a> and
              we&apos;ll make it happen.
            </p>
          </div>
        </section>

        {/* ── Closing CTA ───────────────────────────────────────────────── */}
        <section className="play-careers__section play-careers__cta">
          <h2 className="play-h2">Sound like you?</h2>
          <p className="play-careers__cta-sub">
            One short application. No cover-letter theatre. Tell us what you&apos;ve
            built and why this matters to you.
          </p>
          <Link href={APPLY_HREF} className="play-btn play-btn-primary">
            Start your application{" "}
            <span className="play-btn__arrow" aria-hidden="true">
              →
            </span>
          </Link>
          <p className="play-join__footnote" style={{ marginTop: "20px" }}>
            Already applied?{" "}
            <Link href={SIGNIN_HREF}>Sign in to check where it stands →</Link>
          </p>
          <p className="play-join__footnote">
            Renting, and here for the product?{" "}
            <Link href="/">You want the waitlist →</Link>
          </p>
          <p className="play-join__footnote">
            Questions first? Write to us at{" "}
            <a href="mailto:careers@accqui.com">careers@accqui.com</a>.
          </p>
        </section>
      </main>
    </div>
  );
}
