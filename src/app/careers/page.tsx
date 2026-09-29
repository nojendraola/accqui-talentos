import Link from "next/link";
import type { Metadata } from "next";
import { CareersFooter } from "@/components/careers/CareersFooter";
import { CareersNav } from "@/components/careers/CareersNav";
import { VacancyExplorer } from "@/components/careers/VacancyExplorer";
import {
  CAREER_TEAMS,
  CAREER_VACANCIES,
  CLOSING_LABEL,
  CLOSING_NOTE,
  CLOSING_SHORT,
  TOTAL_OPENINGS,
  WORK_PATTERN,
} from "@/lib/careers/vacancies";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Careers",
  description:
    "Join Accqui and help build careful, trusted technology for UK renters. Open roles in engineering, social and growth, business operations, legal and partnerships.",
  path: "/careers",
});

const ABOUT = [
  {
    title: "What we are building",
    body: "A renter intelligence platform for the UK: structured reviews of landlords, agents, properties and areas, evidence-grade move-in records, and tools that help renters understand what is happening and what to do next.",
  },
  {
    title: "Where we are",
    body: "Early stage and founder-led, founded in London and building for renters across the UK. Small team, live product, real users, and a lot still to decide.",
  },
  {
    title: "How the team is shaped",
    body: "Lead roles report directly to the founder. Interns report to the lead for their area, or to the founder until that lead is in place. Everyone sees the whole system, not one corner of it.",
  },
] as const;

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

const FAQ = [
  {
    q: "Can I apply for more than one role?",
    a: "Yes. Choose up to three roles in one application. We care more about where your strengths fit than forcing you into one label.",
  },
  {
    q: "What level are these roles?",
    a: "Entry level to early career. Internships suit students and recent graduates. Lead roles suit people early in their career who are ready to own an area and work directly with the founder.",
  },
  {
    q: "Where would I work?",
    a: "Remote or hybrid, anywhere in the UK. Accqui was founded in London and we meet in person when it helps, but none of the roles require you to be in an office every day.",
  },
  {
    q: "Do you sponsor visas?",
    a: "No. You need to already have the right to work in the UK for the duration of the role.",
  },
  {
    q: "Is there a closing date?",
    a: `Yes. Every role currently listed closes on ${CLOSING_LABEL}. ${CLOSING_NOTE} Applications are read as they arrive, so there is no advantage in waiting.`,
  },
  {
    q: "Do I need housing-sector experience?",
    a: "No. Direct experience can help, but curiosity, judgement, learning speed, and care for renters matter across every team.",
  },
  {
    q: "What happens after I submit?",
    a: "A person reviews your application. You can then sign in to your portal to follow its status and see any next steps.",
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
              Accqui is building the renter intelligence platform for the UK.
              We combine structured data, responsible AI and human judgement,
              and we are looking for early-career people who want real
              ownership of a hard, real-world problem.
            </p>
            <div className="careers-hero__actions">
              <Link href="#vacancies" className="play-btn play-btn-primary">
                See open roles{" "}
                <span className="play-btn__arrow" aria-hidden="true">↓</span>
              </Link>
              <Link href="#process" className="careers-text-link">
                How we hire <span aria-hidden="true">↗</span>
              </Link>
            </div>
          </div>

          <dl className="careers-glance" aria-label="Careers at a glance">
            <div>
              <dt>Open roles</dt>
              <dd>
                {CAREER_VACANCIES.length}
                {TOTAL_OPENINGS > CAREER_VACANCIES.length && (
                  <small>{TOTAL_OPENINGS} places</small>
                )}
              </dd>
            </div>
            <div>
              <dt>Teams</dt>
              <dd>{CAREER_TEAMS.length}</dd>
            </div>
            <div>
              <dt>Work pattern</dt>
              <dd>{WORK_PATTERN}</dd>
            </div>
            <div>
              <dt>Level</dt>
              <dd>Entry to early career</dd>
            </div>
            <div>
              <dt>Closing date</dt>
              <dd>{CLOSING_SHORT}</dd>
            </div>
            <div>
              <dt>Right to work</dt>
              <dd>UK required, no sponsorship</dd>
            </div>
          </dl>
        </section>

        <section id="about" className="careers-section careers-about">
          <div className="careers-section__intro">
            <p className="careers-kicker">About Accqui</p>
            <h2>A small team on a large problem.</h2>
          </div>
          <div className="careers-about__grid">
            {ABOUT.map((item) => (
              <article key={item.title}>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </section>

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

        <section id="vacancies" className="careers-section careers-vacancies">
          <div className="careers-section__intro careers-section__intro--wide">
            <div>
              <p className="careers-kicker">Open roles</p>
              <h2>Find the problem you want to own.</h2>
            </div>
            <p>
              Every role listed here is open until {CLOSING_SHORT}. Each page
              sets out the work, what we are looking for, who you would report
              to, and how the process runs, and you can download it as a PDF.
              You can choose up to three roles in one application.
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
                  for those areas. Around 25 to 35 minutes.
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
                  questions, and how you approach uncertain problems. Each
                  role page says what that conversation covers.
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
            {FAQ.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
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
