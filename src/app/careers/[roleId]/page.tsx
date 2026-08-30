import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CareersFooter } from "@/components/careers/CareersFooter";
import { CareersNav } from "@/components/careers/CareersNav";
import {
  CAREER_VACANCIES,
  findCareerVacancy,
} from "@/lib/careers/vacancies";
import { buildMetadata } from "@/lib/seo";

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
      title: "Vacancy not found",
      description: "Explore current opportunities to help build Accqui.",
      path: `/careers/${roleId}`,
      noindex: true,
    });
  }

  return buildMetadata({
    title: vacancy.title,
    description: `${vacancy.summary} Explore the ${vacancy.title} opportunity at Accqui.`,
    path: `/careers/${vacancy.id}`,
  });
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
    (candidate) =>
      candidate.teamId === vacancy.teamId && candidate.id !== vacancy.id,
  ).slice(0, 3);

  return (
    <div className="dsgn-play careers-page">
      <a href="#main" className="play-skip">Skip to content</a>
      <CareersNav />
      <main id="main">
        <header className="vacancy-hero">
          <nav aria-label="Breadcrumb" className="vacancy-breadcrumb">
            <Link href="/careers">Careers</Link>
            <span aria-hidden="true">/</span>
            <Link href="/careers#vacancies">Vacancies</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{vacancy.title}</span>
          </nav>
          <div className="vacancy-hero__grid">
            <div>
              <p className="careers-kicker">{vacancy.team}</p>
              <h1>{vacancy.title}</h1>
              <p className="vacancy-hero__summary">{vacancy.summary}</p>
              <div className="vacancy-hero__actions">
                <Link
                  href={`/join/apply?role=${vacancy.id}`}
                  className="play-btn play-btn-primary"
                >
                  Apply for this role{" "}
                  <span className="play-btn__arrow" aria-hidden="true">↗</span>
                </Link>
                <Link href="/careers#vacancies" className="careers-text-link">
                  Explore all roles
                </Link>
              </div>
            </div>
            <aside className="vacancy-snapshot" aria-label="Role overview">
              <div>
                <span>Team</span>
                <strong>{vacancy.team}</strong>
              </div>
              <div>
                <span>Commitment</span>
                <strong>{vacancy.engagement}</strong>
              </div>
              <div>
                <span>Location</span>
                <strong>{vacancy.location}</strong>
              </div>
              <div>
                <span>Status</span>
                <strong className="vacancy-snapshot__status">
                  <i aria-hidden="true" /> Applications open
                </strong>
              </div>
            </aside>
          </div>
        </header>

        <div className="vacancy-body">
          <article className="vacancy-description">
            <section>
              <p className="careers-kicker">The opportunity</p>
              <h2>Work close to the problem and the decisions.</h2>
              <p>
                Accqui is a focused team, so this role is broader than a list of
                tickets. You will collaborate across disciplines, learn from
                renter experiences, and help decide what responsible progress
                looks like in your area.
              </p>
            </section>
            <section>
              <p className="careers-kicker">What you will help do</p>
              <h2>Meaningful outcomes, not activity theatre.</h2>
              <ul>
                {vacancy.outcomes.map((outcome) => (
                  <li key={outcome}>{outcome}</li>
                ))}
              </ul>
            </section>
            <section>
              <p className="careers-kicker">You might thrive here if</p>
              <h2>You bring craft, curiosity, and clear judgement.</h2>
              <ul>
                {vacancy.qualities.map((quality) => (
                  <li key={quality}>{quality}</li>
                ))}
                <li>
                  You want your work to improve a real system for the people
                  living inside it.
                </li>
              </ul>
            </section>
            <section className="vacancy-description__note">
              <h2>Do not self-reject.</h2>
              <p>
                Job descriptions describe a direction, not a perfect person.
                If the problem pulls you in and you can show us how you think,
                we would rather hear from you.
              </p>
            </section>
          </article>

          <aside className="vacancy-apply-card">
            <span>Interested?</span>
            <h2>Show us how you think.</h2>
            <p>
              One application can cover up to three roles. It auto-saves, so
              you can leave and return.
            </p>
            <Link
              href={`/join/apply?role=${vacancy.id}`}
              className="careers-light-btn"
            >
              Start your application <span aria-hidden="true">↗</span>
            </Link>
            <small>25–35 minutes when completed thoughtfully.</small>
          </aside>
        </div>

        {related.length > 0 && (
          <section className="related-vacancies">
            <div>
              <p className="careers-kicker">More in {vacancy.team}</p>
              <h2>Explore nearby roles.</h2>
            </div>
            <div className="related-vacancies__grid">
              {related.map((candidate) => (
                <Link
                  key={candidate.id}
                  href={`/careers/${candidate.id}`}
                  className="related-vacancy"
                >
                  <span>{candidate.engagement}</span>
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
