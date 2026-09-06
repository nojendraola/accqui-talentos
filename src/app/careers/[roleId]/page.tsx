import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CareersFooter } from "@/components/careers/CareersFooter";
import { CareersNav } from "@/components/careers/CareersNav";
import {
  ADJUSTMENTS_EMAIL,
  CAREER_VACANCIES,
  CLOSING_LABEL,
  CLOSING_NOTE,
  INFORMAL_CONTACT,
  findCareerVacancy,
} from "@/lib/careers/vacancies";
import { absoluteUrl, buildMetadata, jsonLd } from "@/lib/seo";

export const dynamicParams = false;

export function generateStaticParams() {
  return CAREER_VACANCIES.map((vacancy) => ({ roleId: vacancy.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ roleId: string }>;
}): Promise<Metadata> {
  const { roleId } = await params;
  const vacancy = findCareerVacancy(roleId);
  if (!vacancy) {
    return buildMetadata({
      title: "Role not found",
      description: "Explore current opportunities to help build Accqui.",
      path: `/careers/${roleId}`,
      noindex: true,
    });
  }

  return buildMetadata({
    title: `${vacancy.title} · ${vacancy.engagement}`,
    description: vacancy.summary,
    path: `/careers/${vacancy.id}`,
  });
}

function Section({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <p className="careers-kicker">{kicker}</p>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export default async function VacancyPage({
  params,
}: {
  params: Promise<{ roleId: string }>;
}) {
  const { roleId } = await params;
  const vacancy = findCareerVacancy(roleId);
  if (!vacancy) notFound();

  const related = CAREER_VACANCIES.filter(
    (candidate) => candidate.id !== vacancy.id,
  )
    .sort((a, b) => {
      const sameTeam = (v: typeof a) => (v.teamId === vacancy.teamId ? 0 : 1);
      return sameTeam(a) - sameTeam(b);
    })
    .slice(0, 3);

  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Careers", item: absoluteUrl("/careers") },
      {
        "@type": "ListItem",
        position: 2,
        name: vacancy.title,
        item: absoluteUrl(`/careers/${vacancy.id}`),
      },
    ],
  };

  const applyHref = `/join/apply?role=${vacancy.id}`;
  const pdfHref = `/careers/${vacancy.id}/pdf`;

  return (
    <div className="dsgn-play careers-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbs) }}
      />
      <a href="#main" className="play-skip">Skip to content</a>
      <CareersNav />
      <main id="main">
        <header className="vacancy-hero">
          <nav aria-label="Breadcrumb" className="vacancy-breadcrumb">
            <Link href="/careers">Careers</Link>
            <span aria-hidden="true">/</span>
            <Link href="/careers#vacancies">Open roles</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{vacancy.title}</span>
          </nav>
          <div className="vacancy-hero__grid">
            <div>
              <p className="careers-kicker">
                {vacancy.team} <span aria-hidden="true">/</span>{" "}
                {vacancy.engagement}
              </p>
              <h1>{vacancy.title}</h1>
              <p className="vacancy-hero__summary">{vacancy.summary}</p>
              <div className="vacancy-hero__actions">
                <Link href={applyHref} className="play-btn play-btn-primary">
                  Apply for this role{" "}
                  <span className="play-btn__arrow" aria-hidden="true">↗</span>
                </Link>
                <Link href="/careers#vacancies" className="careers-text-link">
                  All open roles
                </Link>
              </div>
            </div>
            <div className="vacancy-aside">
              <dl className="vacancy-snapshot" aria-label="Role summary">
                <div>
                  <dt>Team</dt>
                  <dd>{vacancy.team}</dd>
                </div>
                <div>
                  <dt>Type</dt>
                  <dd>
                    {vacancy.engagement}
                    {vacancy.openings > 1 && ` · ${vacancy.openings} places`}
                  </dd>
                </div>
                <div>
                  <dt>Level</dt>
                  <dd>{vacancy.level}</dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd>
                    {vacancy.workPattern}, {vacancy.location}
                  </dd>
                </div>
                <div>
                  <dt>Reports to</dt>
                  <dd>{vacancy.reportsTo}</dd>
                </div>
                <div>
                  <dt>Right to work</dt>
                  <dd>UK right to work required. No visa sponsorship.</dd>
                </div>
                <div>
                  <dt>Closing</dt>
                  <dd>
                    {vacancy.closing}
                    <small>{CLOSING_NOTE}</small>
                  </dd>
                </div>
              </dl>

              <div className="vacancy-contact" aria-label="Before you apply">
                <p>
                  For an informal discussion about this role, please contact{" "}
                  <strong>{INFORMAL_CONTACT.name}</strong>,{" "}
                  {INFORMAL_CONTACT.title}, at{" "}
                  <a href={`mailto:${INFORMAL_CONTACT.email}`}>
                    {INFORMAL_CONTACT.email}
                  </a>
                  .
                </p>
                <p>
                  <strong>Closing date:</strong> {CLOSING_LABEL}{" "}
                  <span>({CLOSING_NOTE.replace(/\.$/, "").toLowerCase()})</span>
                </p>
                <a href={pdfHref} className="vacancy-download">
                  <span aria-hidden="true">↓</span> Download this job description
                  (PDF)
                </a>
              </div>
            </div>
          </div>
        </header>

        <div className="vacancy-body">
          <article className="vacancy-description">
            <Section kicker="About the role" title="What this role is for.">
              {vacancy.about.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </Section>

            <Section kicker="What you will do" title="Responsibilities.">
              <ul>
                {vacancy.responsibilities.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Section>

            <Section kicker="What you will bring" title="What we are looking for.">
              <ul>
                {vacancy.requirements.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Section>

            <Section kicker="Nice to have" title="Helpful, not required.">
              <ul>
                {vacancy.niceToHave.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Section>

            <Section kicker="What you will get" title="Why this is worth your time.">
              <ul>
                {vacancy.youWillGet.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Section>

            <Section kicker="How we hire for this role" title="Four steps, no mystery stage.">
              <ol className="vacancy-steps">
                <li>
                  <strong>Apply.</strong> One question at a time, auto-saved.
                  Around 25 to 35 minutes. You can choose up to three roles.
                  Applications close on {vacancy.closing}.
                </li>
                <li>
                  <strong>A person reads it.</strong> Every application is read
                  by someone on the team. Software keeps us organised; it does
                  not decide.
                </li>
                <li>
                  <strong>A conversation.</strong> {vacancy.conversation}
                </li>
                <li>
                  <strong>A clear answer.</strong> Either way, you hear back,
                  and you can follow your status in your portal.
                </li>
              </ol>
            </Section>

            <section className="vacancy-description__note">
              <h2>Do not self-reject.</h2>
              <p>
                Job descriptions describe a direction, not a perfect person.
                If the problem pulls you in and you can show us how you think,
                we would rather hear from you.
              </p>
            </section>

            <section className="vacancy-description__legal">
              <h2>Right to work, equal opportunities and adjustments</h2>
              <p>
                You need to already have the right to work in the UK for the
                duration of the role. We are not able to sponsor visas.
              </p>
              <p>
                Accqui is an equal opportunities organisation. We assess
                applications on judgement, curiosity and evidence, and we
                welcome people from every background. If you need an
                adjustment at any stage of the process, email{" "}
                <a href={`mailto:${ADJUSTMENTS_EMAIL}`}>{ADJUSTMENTS_EMAIL}</a>{" "}
                and we will sort it out with you.
              </p>
            </section>
          </article>

          <aside className="vacancy-apply-card">
            <span>{vacancy.engagement}</span>
            <h2>Show us how you think.</h2>
            <p>
              One application can cover up to three roles. It auto-saves, so
              you can leave and return. Closes {vacancy.closing}.
            </p>
            <Link href={applyHref} className="careers-light-btn">
              Start your application <span aria-hidden="true">↗</span>
            </Link>
            <a href={pdfHref} className="vacancy-apply-card__secondary">
              Download the job description (PDF)
            </a>
            <small>25 to 35 minutes when completed thoughtfully.</small>
          </aside>
        </div>

        {related.length > 0 && (
          <section className="related-vacancies">
            <div>
              <p className="careers-kicker">More open roles</p>
              <h2>Explore nearby roles.</h2>
            </div>
            <div className="related-vacancies__grid">
              {related.map((candidate) => (
                <Link
                  key={candidate.id}
                  href={`/careers/${candidate.id}`}
                  className="related-vacancy"
                >
                  <span>
                    {candidate.team} · {candidate.engagement}
                  </span>
                  <h3>{candidate.title}</h3>
                  <p>{candidate.summary}</p>
                  <strong>View role <i aria-hidden="true">↗</i></strong>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>
      <CareersFooter />
    </div>
  );
}
