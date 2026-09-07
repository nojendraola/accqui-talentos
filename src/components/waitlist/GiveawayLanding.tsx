import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { GiveawayForm } from "./GiveawayForm";
import { InstagramHandleLink } from "./InstagramHandleLink";
import { CheckIcon, TicketIcon } from "./GiveawayIcons";
import { DepthRig } from "./DepthRig";
import { ScrollParallax } from "./ScrollParallax";

// /waitlist — the Accqui waitlist landing with the Diljit Dosanjh ticket
// giveaway (Figma: Accqui Waitlist / Desktop 50:3, / Mobile 50:4). The prize
// count is deliberately not stated anywhere on the page. Server
// Component: all copy renders on the server; only GiveawayForm is a client
// island. Scope: `dsgn-play` (Play tokens) + `gw` (every rule in
// play/giveaway.css is nested under .gw).
//
// Nothing here invents a date, venue or ticket value: the official terms page
// is a placeholder until the founder confirms those, and the ticket card says
// exactly that.
export function GiveawayLanding() {
  return (
    <div className="dsgn-play gw">
      <a href="#main" className="play-skip">Skip to content</a>

      <header className="gw-header">
        <div className="gw-brand">
          <Logo variant="wordmark" tone="ink" size="lg" href="/" ariaLabel="Accqui home" />
          <span className="gw-badge gw-badge--early">Early access</span>
        </div>
        <a href="#waitlist-form" className="gw-hcta" aria-label="Join the waitlist">
          <span className="gw-hcta__long" aria-hidden="true">Join the waitlist</span>
          <span className="gw-hcta__short" aria-hidden="true">Join waitlist</span>
        </a>
      </header>

      <main id="main">
        {/* "Why Accqui" — the opening statement, set larger than the hero so it
            reads like a poster. Same spatial treatment as the homepage hero:
            real HTML cards on a CSS-3D rig, decorative halo aria-hidden.
            Deliberately not labelled a "mission" (voice rule) and phrased as
            what Accqui is being built to do — cashback is not live, and a
            waitlist page must not read as an offer. */}
        <section className="gw-why" aria-labelledby="gw-why-heading">
          <ScrollParallax className="gw-why__inner">
            <div className="gw-why__copy">
              <p className="gw-why__eyebrow">Why Accqui</p>
              <h2 id="gw-why-heading" className="gw-why__title">
                You pay your landlord every month.{" "}
                <span className="gw-why__q">Who pays you back?</span>
              </h2>
              <p className="gw-why__answer">Accqui does.</p>
              <p className="gw-why__lede">
                Rent is the biggest bill most of us pay, and nothing comes back. We&apos;re
                building Accqui so it does: cashback, rewards and benefits earned from the rent
                you already pay.
              </p>
              <p className="gw-why__signoff">Same rent. More back.</p>
              <a href="#waitlist-form" className="play-btn play-btn-primary gw-why__cta">
                Join the waitlist <span className="play-btn__arrow" aria-hidden="true">&darr;</span>
              </a>
            </div>

            <div className="gw-why__scene">
              <div className="gw-why__halo" aria-hidden="true" />
              <div className="gw-orbit gw-orbit--outer" aria-hidden="true">
                <span>Same rent</span>
                <span>More back</span>
              </div>
              <div className="gw-orbit gw-orbit--inner" aria-hidden="true">
                <span>Renters first</span>
              </div>
              <DepthRig>
                <ul className="gw-why__points">
                  <li className="gw-why__point">
                    <b className="gw-why__node gw-why__node--blue" aria-hidden="true">01</b>
                    <h3>Get something back</h3>
                    <p>Cashback, rewards and benefits from the rent you already pay.</p>
                  </li>
                  <li className="gw-why__point">
                    <b className="gw-why__node gw-why__node--lime" aria-hidden="true">02</b>
                    <h3>Know more before you rent</h3>
                    <p>Renter reviews of landlords, agents, homes and areas.</p>
                  </li>
                  <li className="gw-why__point">
                    <b className="gw-why__node gw-why__node--coral" aria-hidden="true">03</b>
                    <h3>Protect yourself while you rent</h3>
                    <p>Deposit and move-in tools, built for renters.</p>
                  </li>
                </ul>
              </DepthRig>
            </div>
          </ScrollParallax>
        </section>

        <section className="gw-hero" aria-labelledby="gw-headline">
          <div className="gw-story">
            <span className="gw-badge">Waitlist giveaway</span>
            <h1 id="gw-headline" className="gw-h1">Your next reward could be front row.</h1>
            <p className="gw-lede">
              Join Accqui early and enter our Diljit Dosanjh giveaway. Follow <InstagramHandleLink />{" "}
              and tag 2 people in the giveaway-post comments.
            </p>
            <p className="gw-req">
              <CheckIcon size={20} className="gw-req__icon" />
              <span>
                Follow <InstagramHandleLink /> + tag 2 people to complete your entry
              </span>
            </p>

            <div className="gw-scene gw-scene--ticket">
              <div className="gw-signal gw-signal--one" aria-hidden="true">
                <span>01</span><strong>Renter reviews</strong><small>Live</small>
              </div>
              <div className="gw-signal gw-signal--two" aria-hidden="true">
                <span>02</span><strong>Rewards</strong><small>Building</small>
              </div>
              <div className="gw-signal gw-signal--three" aria-hidden="true">
                <span>03</span><strong>Move-in tools</strong><small>Building</small>
              </div>
              <DepthRig intensity={0.8} className="gw-rig--ticket">
            <div className="gw-ticket" role="group" aria-labelledby="gw-ticket-title">
              <div className="gw-ticket__event">
                <span className="gw-ticket__icon" aria-hidden="true">
                  <TicketIcon size={26} />
                </span>
                <div className="gw-ticket__copy">
                  <p className="gw-ticket__eyebrow">Accqui exclusive draw</p>
                  <p id="gw-ticket-title" className="gw-ticket__title">Diljit Dosanjh live</p>
                  <p className="gw-ticket__sub">Concert, venue and date details in official draw terms</p>
                </div>
              </div>
              <div className="gw-ticket__qty">
                <span className="gw-ticket__n">Tickets</span>
                <span className="gw-ticket__unit">Giveaway</span>
              </div>
            </div>
              </DepthRig>
            </div>
          </div>

          <div className="gw-formcol gw-scene gw-scene--form">
            <div className="gw-lift">
              <GiveawayForm />
            </div>
          </div>
        </section>

        <section className="gw-how" aria-labelledby="gw-how-heading">
          <div className="gw-how__head">
            <p className="gw-eyebrow">How it works</p>
            <h2 id="gw-how-heading" className="gw-how__title">Three simple steps. One brilliant bonus.</h2>
          </div>
          <ul className="gw-steps">
            <li className="gw-scene gw-scene--step">
              <DepthRig intensity={0.6} className="gw-step gw-step--one">
              <h3 className="gw-step__title">1. Join the waitlist</h3>
              <p className="gw-step__body">Add your details and Instagram handle.</p>
              </DepthRig>
            </li>
            <li className="gw-scene gw-scene--step">
              <DepthRig intensity={0.6} className="gw-step gw-step--two">
              <h3 className="gw-step__title">
                2. Follow <InstagramHandleLink className="gw-ig gw-ig--inherit" />
              </h3>
              <p className="gw-step__body">Follow our Instagram account so we can verify it.</p>
              </DepthRig>
            </li>
            <li className="gw-scene gw-scene--step">
              <DepthRig intensity={0.6} className="gw-step gw-step--three">
              <h3 className="gw-step__title">3. Tag 2 people</h3>
              <p className="gw-step__body">Comment on the giveaway post and tag two people.</p>
              </DepthRig>
            </li>
          </ul>
        </section>
      </main>

      <footer className="gw-footer">
        <span className="gw-footer__brand">
          <Logo variant="wordmark" tone="paper" size="md" href="/" ariaLabel="Accqui home" />
        </span>
        <p className="gw-footer__disclaimer">
          Giveaway subject to official terms, eligibility and availability.
        </p>
        <nav className="gw-footer__links" aria-label="Legal">
          <Link href="/privacy">Privacy Notice</Link>
          <span aria-hidden="true">•</span>
          <Link href="/giveaway-terms">Giveaway terms</Link>
        </nav>
      </footer>
    </div>
  );
}
