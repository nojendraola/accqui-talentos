import Link from "next/link";
import type { Metadata } from "next";
import { CareersFooter } from "@/components/careers/CareersFooter";
import { CareersNav } from "@/components/careers/CareersNav";
import { VacancyExplorer } from "@/components/careers/VacancyExplorer";
import {
  CAREER_TEAMS,
  CAREER_VACANCIES,
} from "@/lib/careers/vacancies";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Careers",
  description:
    "Join Accqui and help build careful, trusted technology for UK renters. Explore open roles across engineering, product, design, research, content and more.",
  path: "/careers",
});

const PRINCIPLES = [
  {
    number: "01",
    title: "Truth before theatre.",
    body: "We would rather explain uncertainty clearly than make a louder claim. That applies to our product, our research, and the way we work together.",
  },
  {
    number: "02",
    title: "Small team, real ownership.",
    body: "The person closest to a problem helps shape the decision. You will see the whole system, not one carefully fenced-off corner of it.",
  },
  {
    number: "03",
    title: "AI with boundaries.",
    body: "Automation should make people more capable, not make unearned decisions for them. Provenance, evaluation, and human judgement come first.",
  },
  {
    number: "04",
    title: "Care is a shipping skill.",
    body: "Speed matters. So do accessibility, privacy, clear language, and the work that keeps a fast decision from becoming somebody else's problem.",
  },
] as const;

const WORKSTREAMS = [
  {
    label: "01 · Renter intelligence",
    title: "Turn renter experience into structured signal.",
    body: "Build trustworthy review systems that separate landlord, agent, property and area experience while protecting the renter behind the data.",
  },
  {
    label: "02 · TalentOS",
    title: "Operate a human hiring system at software speed.",
    body: "Connect role discovery, applications, interviews and decisions in a workflow where AI assists and people remain accountable.",
  },
  {
    label: "03 · Research operations",
    title: "Close the loop between listening and strategy.",
    body: "Turn consented renter stories into a governed research queue and publish useful learning without exposing the people behind it.",
  },
] as const;

export default function CareersPage() {
  return (
    <div className="dsgn-play careers-page">
      <a href="#main" className="play-skip">Skip to content</a>
      <CareersNav />

      <main id="main">
        <section className="careers-hero" aria-labelledby="careers-title">
          <div className="careers-hero__copy">
            <p className="careers-kicker">
              Accqui careers <span aria-hidden="true">/</span> United Kingdom
            </p>
            <h1 id="careers-title">
              Build technology for a system that{" "}
              <span>forgot the renter.</span>
            </h1>
            <p className="careers-hero__lede">
              Accqui is building the renter intelligence platform for Britain.
              We combine structured data, responsible AI and human judgement,
              and we are hiring people who want meaningful ownership of a hard
              real-world problem.
            </p>
            <div className="careers-hero__actions">
              <Link href="#vacancies" className="play-btn play-btn-primary">
                Explore open roles{" "}
                <span className="play-btn__arrow" aria-hidden="true">↓</span>
              </Link>
              <Link href="#life" className="careers-text-link">
                See how we work <span aria-hidden="true">↗</span>
              </Link>
            </div>
            <ul className="careers-hero__proof" aria-label="How Accqui works">
              <li>Evidence before claims</li>
              <li>Human judgement stays human</li>
              <li>Privacy by design</li>
            </ul>
          </div>

          <div className="careers-signal" aria-label="Accqui careers overview">
            <div className="careers-signal__top">
              <span>ACCQUI / TALENTOS</span>
              <span className="careers-signal__live">
                <i aria-hidden="true" /> Applications open
              </span>
            </div>
            <div className="careers-signal__orb" aria-hidden="true">
              <span className="careers-signal__orbit careers-signal__orbit--one" />
              <span className="careers-signal__orbit careers-signal__orbit--two" />
              <span className="careers-signal__core">A</span>
            </div>
            <div className="careers-signal__grid">
              <div>
                <strong>{CAREER_VACANCIES.length}</strong>
                <span>open roles</span>
              </div>
              <div>
                <strong>{CAREER_TEAMS.length}</strong>
                <span>teams</span>
              </div>
              <div>
                <strong>UK</strong>
                <span>wide</span>
              </div>
              <div>
                <strong>01</strong>
                <span>shared mission</span>
              </div>
            </div>
            <div className="careers-signal__line">
              <span>RESEARCH</span>
              <i aria-hidden="true" />
              <span>BUILD</span>
              <i aria-hidden="true" />
              <span>LISTEN</span>
            </div>
          </div>
        </section>

        <div className="careers-marquee" aria-label="Teams hiring">
          {CAREER_TEAMS.map((team) => (
            <span key={team.id}>
              {team.name} <i aria-hidden="true">✦</i>
            </span>
          ))}
        </div>

        <section id="life" className="careers-section careers-life">
          <div className="careers-section__intro">
            <p className="careers-kicker">How we work</p>
            <h2>High-velocity execution. Grown-up responsibility.</h2>
            <p>
              We operate with the pace and creative range of a focused technology
              company, backed by clear systems for quality, privacy and human
              accountability.
            </p>
          </div>
          <div className="careers-principles">
            {PRINCIPLES.map((principle) => (
              <article key={principle.number} className="careers-principle">
                <span>{principle.number}</span>
                <h3>{principle.title}</h3>
                <p>{principle.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="careers-work">
          <div className="careers-work__heading">
            <p className="careers-kicker careers-kicker--light">
              What you will help shape
            </p>
            <h2>The platform is focused enough for your decisions to matter.</h2>
          </div>
          <div className="careers-work__grid">
            {WORKSTREAMS.map((stream) => (
              <article key={stream.label}>
                <span>{stream.label}</span>
                <h3>{stream.title}</h3>
                <p>{stream.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="vacancies" className="careers-section careers-vacancies">
          <div className="careers-section__intro careers-section__intro--wide">
            <div>
              <p className="careers-kicker">Open vacancies</p>
              <h2>Find the problem you want to own.</h2>
            </div>
            <p>
              Browse every current opening. You can choose up to three areas
              in one application, so curiosity across disciplines is welcome.
            </p>
          </div>
          <VacancyExplorer teams={CAREER_TEAMS} vacancies={CAREER_VACANCIES} />
        </section>

        <section id="process" className="careers-section careers-process">
          <div className="careers-section__intro">
            <p className="careers-kicker">How we hire</p>
            <h2>A human process, with no mystery stage.</h2>
            <p>
              We use software to keep the process organised. People read,
              discuss, interview, and make every decision.
            </p>
          </div>
          <ol className="careers-process__steps">
            <li>
              <span>01</span>
              <div>
                <h3>Tell us how you think</h3>
                <p>
                  The application is one question at a time and auto-saves.
                  Choose up to three roles and answer the questions that matter
                  for those areas.
                </p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <h3>A person reads it</h3>
                <p>
                  We look for judgement, curiosity, evidence, and signs that
                  you care about the problem. Proper reading takes days, not
                  minutes.
                </p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <h3>A useful conversation</h3>
                <p>
                  If there is a promising match, we talk about the work, your
                  questions, and how you approach uncertain problems.
                </p>
              </div>
            </li>
            <li>
              <span>04</span>
              <div>
                <h3>A clear answer</h3>
                <p>
                  You can check your application status in your portal. Silence
                  is not a stage in our hiring process.
                </p>
              </div>
            </li>
          </ol>
        </section>

        <section className="careers-section careers-faq">
          <div className="careers-section__intro">
            <p className="careers-kicker">Questions, answered</p>
            <h2>Before you apply.</h2>
          </div>
          <div className="careers-faq__list">
            <details>
              <summary>Can I apply for more than one role?</summary>
              <p>
                Yes. Choose up to three roles in one application. We care more
                about where your strengths fit than forcing you into one label.
              </p>
            </details>
            <details>
              <summary>Do I need housing-sector experience?</summary>
              <p>
                No. Direct experience can help, but curiosity, judgement,
                learning speed, and care for renters matter across every team.
              </p>
            </details>
            <details>
              <summary>Where is Accqui based?</summary>
              <p>
                Accqui was founded in London and is building for renters across
                the United Kingdom. Each vacancy page states the location
                information currently available.
              </p>
            </details>
            <details>
              <summary>What happens after I submit?</summary>
              <p>
                A person reviews your application. You can then sign in to your
                portal to follow its status and see any next steps.
              </p>
            </details>
          </div>
        </section>

        <section id="signin" className="careers-candidate-hub">
          <div>
            <p className="careers-kicker careers-kicker--light">
              Your application
            </p>
            <h2>Already started?</h2>
            <p>
              Pick up a saved application or check where a submitted one
              stands. Your portal keeps the whole process in one place.
            </p>
          </div>
          <div className="careers-candidate-hub__actions">
            <Link href="/auth/signin?next=/portal" className="careers-light-btn">
              Sign in to your portal <span aria-hidden="true">↗</span>
            </Link>
            <Link href="/join/apply" className="careers-dark-link">
              Start a new application
            </Link>
          </div>
        </section>
      </main>

      <CareersFooter />
    </div>
  );
}
