import Link from "next/link";
import { ReviewFlow } from "./ReviewFlow";

// Renting-reviews waitlist landing (site root "/"). Light Play design ported
// from the approved mockup. Server Component: all the marketing copy renders
// on the server for SEO; only the one-question-per-screen ReviewFlow below is
// a Client Component.
//
// Scope: the root carries `dsgn-play` (so every Play design token resolves)
// plus `wl` (every rule in play/waitlist.css is scoped under `.wl`, so nothing
// leaks into or out of the shared Play classes).
//
// Waitlist count: DELIBERATELY NEVER SHOWN. Founder directive — the waitlist
// count must not be displayed on any public or user-facing surface, whether a
// real number or a fabricated one. The nav shows a number-free label only. Do
// NOT wire a live count here (or anywhere users can see it).
export function WaitlistLanding() {
  return (
    <div className="dsgn-play wl">
      <div className="nav">
        <Link href="/home" className="brand">Accqui</Link>
        <div className="nav-links">
          <Link href="/story">Research</Link>
          <Link href="/careers">Careers</Link>
          <Link href="/auth/signin?next=/portal">Sign in</Link>
        </div>
      </div>

      <div className="wrap">
        <section className="hero">
          <div>
            <span className="eyebrow">Renting reviews · UK</span>
            <h1 className="headline">
              Review your rent. <span className="hl">Shape what gets built.</span>
            </h1>
            <p className="sub">
              Rate and review your landlord, your place, and your area. Join the
              Accqui waitlist. Your structured review helps us understand where
              renting breaks down and what renters need next.
            </p>
            <div className="hero-cta">
              <a className="btn-primary" href="#flow">
                Start my review <span className="arr">&rarr;</span>
              </a>
              <span className="hero-note">Anonymous · 2 minutes</span>
            </div>
          </div>
          <div className="concert">
            <span className="tk">
              <span className="dot"></span> Accqui renter intelligence
            </span>
            <h3>One review. Four dimensions. Better signal.</h3>
            <p>Landlord, agent, property and area — captured separately, read together.</p>
            <a className="cbtn" href="#flow">
              Add your review &rarr;
            </a>
            <span className="silh" aria-hidden="true">
              ◫
            </span>
          </div>
        </section>

        <section className="flow-sec" id="flow">
          <ReviewFlow />
        </section>

        <section className="why">
          <span className="eyebrow">Why we&apos;re doing this</span>
          <h2>We&apos;re listening to renters first, because your voice matters.</h2>
          <p className="lede">
            We&apos;re building tenant tools for the eleven million people who rent
            in Britain. Your review joins thousands of others
            so the next renter can see the truth, and so what we build reflects
            what you actually lived.
          </p>
          <div className="pillars">
            <div className="pillar hi">
              <div className="em" aria-hidden="true">
                💸
              </div>
              <h3>Protect your deposit</h3>
              <p>
                £5.5bn of deposits sit in schemes, and barely 1% is ever
                challenged. We&apos;re building the tools to get yours back.
              </p>
              <span className="tag">Building first</span>
            </div>
            <div className="pillar hi">
              <div className="em" aria-hidden="true">
                🏠
              </div>
              <h3>See a property&apos;s history before you rent</h3>
              <p>
                Every review becomes searchable history, the landlord, the
                property, the area, so you can check before you sign, not after
                you&apos;ve moved in.
              </p>
              <span className="tag">Building</span>
            </div>
            <div className="pillar">
              <div className="em" aria-hidden="true">
                🛡️
              </div>
              <h3>We never charge landlords</h3>
              <p>
                Not a penny. No landlord can pay us to hide a bad review or
                manipulate what renters see. We answer to tenants only.
              </p>
            </div>
            <div className="pillar">
              <div className="em" aria-hidden="true">
                👂
              </div>
              <h3>Built from your experience</h3>
              <p>
                Every answer shapes the roadmap. We&apos;d rather build what
                renters actually need than guess, so we ask you first.
              </p>
            </div>
          </div>
          <div className="band">
            <span className="eyebrow">Our promise</span>
            <h3>Your story stays yours.</h3>
            <p>
              We keep your{" "}
              <span className="strong">
                name and email private and never show them publicly
              </span>
              . Reviews are shown{" "}
              <span className="strong">
                anonymously, in your words, never with your name
              </span>
              . And because we take nothing from landlords, no one can pay to
              change what you see.
            </p>
          </div>
          <div className="give-sec">
            <div className="em" aria-hidden="true">
              ◫
            </div>
            <h3>Help build the renter intelligence layer.</h3>
            <p>
              Share a structured review, join the waitlist, and help Accqui
              decide which renter problems need action first.
            </p>
            <a className="give-a" href="#flow">
              Add my review &rarr;
            </a>
          </div>
        </section>

        <footer>
          <span>© 2026 Accqui · Listening first.</span>
          <span>
            <Link href="/privacy">Privacy</Link> &nbsp;·&nbsp;{" "}
            <Link href="/home">Explore the platform &rarr;</Link>
          </span>
        </footer>
      </div>
    </div>
  );
}
