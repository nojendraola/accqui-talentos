import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { GiveawayForm } from "./GiveawayForm";
import { InstagramHandleLink } from "./InstagramHandleLink";
import { CheckIcon, TicketIcon } from "./GiveawayIcons";

// /waitlist — the Accqui waitlist landing with the Diljit Dosanjh ticket
// giveaway (Figma: Accqui Waitlist / Desktop 50:3, / Mobile 50:4). Server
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
          <Logo variant="lockup" size="sm" hideMark href="/" ariaLabel="Accqui home" />
          <span className="gw-badge gw-badge--early">Early access</span>
        </div>
        <a href="#waitlist-form" className="gw-hcta" aria-label="Join the waitlist">
          <span className="gw-hcta__long" aria-hidden="true">Join the waitlist</span>
          <span className="gw-hcta__short" aria-hidden="true">Join waitlist</span>
        </a>
      </header>

      <main id="main">
        <section className="gw-hero" aria-labelledby="gw-headline">
          <div className="gw-story">
            <span className="gw-badge">
              Waitlist giveaway <span className="gw-badge__dot" aria-hidden="true">•</span>{" "}
              <span className="gw-sr">, </span>2 tickets
            </span>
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
                <span className="gw-ticket__n">2×</span>
                <span className="gw-ticket__unit">Tickets</span>
              </div>
            </div>
          </div>

          <div className="gw-formcol">
            <GiveawayForm />
          </div>
        </section>

        <section className="gw-how" aria-labelledby="gw-how-heading">
          <div className="gw-how__head">
            <p className="gw-eyebrow">How it works</p>
            <h2 id="gw-how-heading" className="gw-how__title">Three simple steps. One brilliant bonus.</h2>
          </div>
          <ul className="gw-steps">
            <li className="gw-step gw-step--one">
              <h3 className="gw-step__title">1. Join the waitlist</h3>
              <p className="gw-step__body">Add your details and Instagram handle.</p>
            </li>
            <li className="gw-step gw-step--two">
              <h3 className="gw-step__title">
                2. Follow <InstagramHandleLink className="gw-ig gw-ig--inherit" />
              </h3>
              <p className="gw-step__body">Follow our Instagram account so we can verify it.</p>
            </li>
            <li className="gw-step gw-step--three">
              <h3 className="gw-step__title">3. Tag 2 people</h3>
              <p className="gw-step__body">Comment on the giveaway post and tag two people.</p>
            </li>
          </ul>
        </section>
      </main>

      <footer className="gw-footer">
        <span className="gw-footer__brand">
          <Logo variant="lockup" size="sm" hideMark href="/" ariaLabel="Accqui home" />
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
