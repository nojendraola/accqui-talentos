import Link from "next/link";
import { Logo } from "@/components/ui/Logo";

const platformModules = [
  {
    index: "01",
    eyebrow: "Renter intelligence",
    title: "Turn lived experience into structured signal.",
    body: "Collect detailed, consented reviews across landlords, agents, properties and areas. Keep identity private while preserving the evidence behind every insight.",
    href: "/",
    cta: "Review your rent",
    points: ["Structured review capture", "Anonymous publishing consent", "Research-ready signals"],
  },
  {
    index: "02",
    eyebrow: "Accqui TalentOS",
    title: "Run a complete, human-governed hiring workflow.",
    body: "Move from role discovery to application, review, interview and decision in one connected operating system, with AI assisting the work rather than making the decision.",
    href: "/careers",
    cta: "Explore careers",
    points: ["Role-aware applications", "Interview operations", "Candidate portal"],
  },
  {
    index: "03",
    eyebrow: "Research operations",
    title: "Close the loop between listening and product strategy.",
    body: "Receive renter stories, organise the research queue, identify recurring patterns and publish accountable learning without exposing the people behind it.",
    href: "/story",
    cta: "Share a renting story",
    points: ["Consent-led testimony", "Human research queue", "Published learning"],
  },
] as const;

const governance = [
  ["Human authority", "AI can organise, summarise and surface patterns. People approve every hiring decision and every published research conclusion."],
  ["Traceable inputs", "Important outputs stay connected to the application, transcript, review or story that produced them."],
  ["Permission by design", "Private candidate and renter data is separated from anything intended for publication."],
  ["Operational visibility", "Statuses, audit history, email outcomes and next actions remain visible to the people responsible for the workflow."],
] as const;

export function DesignPlay() {
  return (
    <div className="dsgn-play saas-home">
      <a href="#main" className="play-skip">Skip to content</a>

      <header className="saas-nav">
        <div className="saas-nav__inner">
          <Logo variant="lockup" size="md" href="/home" ariaLabel="Accqui platform home" hideMark />
          <nav className="saas-nav__links" aria-label="Primary navigation">
            <Link href="#platform">Platform</Link>
            <Link href="#intelligence">AI & governance</Link>
            <Link href="/heard">Research</Link>
            <Link href="/careers">Careers</Link>
          </nav>
          <div className="saas-nav__actions">
            <Link href="/auth/signin?next=/portal" className="saas-nav__signin">Sign in</Link>
            <Link href="/" className="saas-btn saas-btn--primary">Review your rent</Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="saas-hero" aria-labelledby="saas-title">
          <div className="saas-hero__copy">
            <p className="saas-kicker"><span /> Renter intelligence platform</p>
            <h1 id="saas-title">The operating system for understanding renting.</h1>
            <p className="saas-hero__lede">
              Accqui combines structured renter intelligence, AI-assisted operations
              and human judgement to turn fragmented experiences into accountable action.
            </p>
            <div className="saas-hero__actions">
              <Link href="/" className="saas-btn saas-btn--primary">Review your rent <span aria-hidden="true">↗</span></Link>
              <Link href="/careers" className="saas-btn saas-btn--secondary">Explore careers</Link>
            </div>
            <div className="saas-hero__assurance" aria-label="Platform commitments">
              <span>UK focused</span>
              <span>Privacy by design</span>
              <span>Human-governed AI</span>
            </div>
          </div>

          <div className="saas-console" aria-label="Accqui platform workflow preview">
            <div className="saas-console__bar">
              <span>ACCQUI INTELLIGENCE CLOUD</span>
              <span className="saas-console__status"><i /> Operational</span>
            </div>
            <div className="saas-console__body">
              <div className="saas-console__summary">
                <p>Unified operations</p>
                <h2>Signal to action</h2>
                <span>Three controlled workflows. One accountable system.</span>
              </div>
              <div className="saas-console__pipeline" aria-label="Workflow stages">
                <article>
                  <span className="saas-console__icon">R</span>
                  <div><strong>Review intelligence</strong><small>Structured renter signal</small></div>
                  <b>Live</b>
                </article>
                <article>
                  <span className="saas-console__icon saas-console__icon--violet">T</span>
                  <div><strong>TalentOS</strong><small>Application to decision</small></div>
                  <b>Live</b>
                </article>
                <article>
                  <span className="saas-console__icon saas-console__icon--green">I</span>
                  <div><strong>Research intelligence</strong><small>Stories to published learning</small></div>
                  <b>Live</b>
                </article>
              </div>
              <div className="saas-console__footer">
                <span>AI ASSISTANCE</span><i /><span>HUMAN REVIEW</span><i /><span>TRACEABLE OUTPUT</span>
              </div>
            </div>
          </div>
        </section>

        <section className="saas-proof" aria-label="Platform capabilities">
          <p>Built for high-trust workflows</p>
          <div>
            <span>Structured capture</span>
            <span>Candidate operations</span>
            <span>Research intelligence</span>
            <span>Consent controls</span>
            <span>Auditable decisions</span>
          </div>
        </section>

        <section id="platform" className="saas-section saas-platform">
          <div className="saas-section__header">
            <div>
              <p className="saas-kicker"><span /> Platform</p>
              <h2>Three products. One clear operating model.</h2>
            </div>
            <p>
              Each workflow has its own permissions and purpose. Together they give
              Accqui a reliable system for listening, operating and publishing what is learned.
            </p>
          </div>
          <div className="saas-platform__grid">
            {platformModules.map((module) => (
              <article key={module.index} className="saas-module">
                <div className="saas-module__top"><span>{module.index}</span><small>{module.eyebrow}</small></div>
                <h3>{module.title}</h3>
                <p>{module.body}</p>
                <ul>{module.points.map((point) => <li key={point}>{point}</li>)}</ul>
                <Link href={module.href}>{module.cta} <span aria-hidden="true">↗</span></Link>
              </article>
            ))}
          </div>
        </section>

        <section id="intelligence" className="saas-intelligence">
          <div className="saas-intelligence__intro">
            <p className="saas-kicker saas-kicker--light"><span /> Accqui AI</p>
            <h2>AI that improves the operation, not replaces accountability.</h2>
            <p>
              Accqui uses AI for high-volume cognitive work: organising applications,
              summarising interviews and helping researchers see patterns. Authority stays human.
            </p>
            <div className="saas-intelligence__flow" aria-label="AI governance workflow">
              <span>Source data</span><i>→</i><span>AI assistance</span><i>→</i><span>Human review</span><i>→</i><span>Approved action</span>
            </div>
          </div>
          <div className="saas-governance">
            {governance.map(([title, body], index) => (
              <article key={title}><span>0{index + 1}</span><div><h3>{title}</h3><p>{body}</p></div></article>
            ))}
          </div>
        </section>

        <section className="saas-section saas-workflows">
          <div className="saas-section__header">
            <div>
              <p className="saas-kicker"><span /> Connected workflows</p>
              <h2>From first signal to a responsible next step.</h2>
            </div>
          </div>
          <div className="saas-workflows__lanes">
            <article>
              <span>RENTER</span>
              <ol><li>Submit review</li><li>Structure signal</li><li>Join waitlist</li></ol>
              <Link href="/">Start a review →</Link>
            </article>
            <article>
              <span>TALENT</span>
              <ol><li>Choose vacancy</li><li>Apply and interview</li><li>Receive decision</li></ol>
              <Link href="/careers">View open roles →</Link>
            </article>
            <article>
              <span>RESEARCH</span>
              <ol><li>Share story</li><li>Human synthesis</li><li>Publish learning</li></ol>
              <Link href="/heard">Read what we heard →</Link>
            </article>
          </div>
        </section>

        <section className="saas-cta">
          <p className="saas-kicker saas-kicker--light"><span /> Work with Accqui</p>
          <h2>Help build the intelligence layer renting has been missing.</h2>
          <div>
            <Link href="/careers" className="saas-btn saas-btn--light">Explore open roles <span aria-hidden="true">↗</span></Link>
            <Link href="/story" className="saas-cta__link">Share your renting story</Link>
          </div>
        </section>
      </main>

      <footer className="saas-footer">
        <div className="saas-footer__top">
          <div><Logo variant="lockup" size="lg" href="/home" ariaLabel="Accqui platform home" hideMark /><p>Renter intelligence, operated responsibly.</p></div>
          <nav aria-label="Platform footer"><h2>Platform</h2><Link href="/">Renter reviews</Link><Link href="/story">Share a story</Link><Link href="/heard">What we heard</Link></nav>
          <nav aria-label="Company footer"><h2>Company</h2><Link href="/careers">Careers</Link><Link href="/auth/signin?next=/portal">Sign in</Link><a href="mailto:hello@accqui.com">Contact</a></nav>
          <nav aria-label="Legal footer"><h2>Legal</h2><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav>
        </div>
        <div className="saas-footer__bottom"><span>© 2026 Accqui · London, United Kingdom</span><span>Human-governed AI · Privacy by design</span></div>
      </footer>
    </div>
  );
}
