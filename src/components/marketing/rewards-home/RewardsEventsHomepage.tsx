import Link from "next/link";
import {
  ArrowRight,
  BadgePoundSterling,
  Building2,
  CalendarHeart,
  Check,
  Coffee,
  FileCheck2,
  LockKeyhole,
  MapPinned,
  Sparkles,
  Ticket,
  Users,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { HomepageEvents } from "./HomepageEvents";

const steps = [
  {
    number: "01",
    title: "Show eligible rent",
    copy: "Add the rent details and evidence requested. Payments made directly, through a housemate, by a parent or sponsor, or to student accommodation may be considered.",
    icon: FileCheck2,
  },
  {
    number: "02",
    title: "Earn confirmed points",
    copy: "Accqui Points are added only after the evidence and eligibility checks are complete. Pending is never presented as earned.",
    icon: Sparkles,
  },
  {
    number: "03",
    title: "Use them your way",
    copy: "Choose an eligible local reward or apply available points towards an event ticket. The exact saving is shown before you confirm.",
    icon: Ticket,
  },
] as const;

const faqs = [
  ["Is Accqui free?", "Yes. Renters do not pay to join, earn Accqui Points or use an eligible reward."],
  ["How do I earn Accqui Points?", "Submit the requested details and evidence for an eligible rent payment. Points are added only after Accqui confirms the submission under the current reward policy."],
  ["What if my parent or sponsor pays my rent?", "The resident may still be eligible when a parent or sponsor pays. Accqui may ask for accommodation evidence and payment proof that connect the payment to the resident and rental period."],
  ["What if I send rent to a housemate?", "Shared-payment arrangements may be considered. You may need evidence of your agreed share, your transfer and, where needed, the household rent payment."],
  ["Can I use points for an event ticket?", "For eligible events, yes. Available points can reduce the ticket’s cash price, subject to the event’s price floor and the final server quote."],
  ["Does Accqui charge a booking fee?", "No. The Accqui booking fee is £0. You see the ticket price, any accepted points saving and the final amount before you pay."],
  ["Do points always pay for the whole ticket?", "No. Each event has its own price and minimum cash amount. Accqui shows the accepted points, saving and remaining amount before payment."],
  ["When do I receive my ticket?", "A ticket is issued only after the payment is confirmed and the accepted points operation completes. Returning from a payment screen alone does not mean a ticket has been issued."],
  ["What if my evidence cannot be confirmed?", "The submission may remain in review, ask for clearer evidence, be rejected or be identified as a duplicate. Accqui will show the next available action without exposing internal fraud controls."],
  ["How is my information handled?", "Rent evidence is used to assess the submission and is not shown to participating businesses. Read the Privacy notice before uploading and avoid including information that is not requested."],
  ["How can a business or organiser join?", "Use the partner enquiry link below. Accqui reviews each business, venue and offer before anything is published."],
] as const;

export function RewardsEventsHomepage() {
  return (
    <div className="rewards-home">
      <a className="rh-skip" href="#main-content">Skip to content</a>

      <header className="rh-header">
        <nav className="rh-nav" aria-label="Main navigation">
          <Logo variant="wordmark" tone="ink" size="md" href="/" ariaLabel="Accqui home" />
          <div className="rh-nav__links">
            <Link href="#how-it-works">How it works</Link>
            <Link href="/rent-rewards">Rewards</Link>
            <Link href="#events">Events</Link>
            <Link href="/partners">For businesses</Link>
            <Link href="#about">About</Link>
          </div>
          <div className="rh-nav__actions">
            <Link href="/auth/signin?next=/app">Sign in</Link>
            <Link className="rh-button rh-button--small" href="/auth/signup?next=/app">Join free</Link>
          </div>
        </nav>
      </header>

      <main id="main-content">
        <section className="rh-hero" aria-labelledby="rh-hero-title">
          <div className="rh-hero__copy">
            <p className="rh-eyebrow"><span aria-hidden="true">♥</span> Rent rewards, made for real life</p>
            <h1 id="rh-hero-title">Pay rent.<br /><em>Earn rewards.</em><br />Book experiences.</h1>
            <p className="rh-hero__lede">Turn an eligible rent payment into Accqui Points, then use them with local partners or towards event tickets.</p>
            <div className="rh-actions">
              <Link className="rh-button" href="/auth/signup?next=/app">Join free <ArrowRight size={18} aria-hidden="true" /></Link>
              <Link className="rh-button rh-button--secondary" href="#how-it-works">See how it works</Link>
            </div>
            <ul className="rh-trust-row" aria-label="Accqui membership highlights">
              <li><Check size={16} aria-hidden="true" /> Free for renters</li>
              <li><Check size={16} aria-hidden="true" /> No bank connection required</li>
              <li><Check size={16} aria-hidden="true" /> Keep paying rent as normal</li>
            </ul>
          </div>

          <div className="rh-hero__visual" aria-label="Illustrative Accqui rewards activity">
            <div className="rh-visual__glow" aria-hidden="true" />
            <div className="rh-phone">
              <div className="rh-phone__top"><Logo variant="mark" size="sm" /><span>9:41</span></div>
              <p>Good evening</p>
              <h2>Your rewards</h2>
              <div className="rh-balance-card">
                <span>Available balance</span>
                <strong>1,000 <small>points</small></strong>
                <p>Worth up to £5 towards an eligible event</p>
              </div>
              <div className="rh-phone__label"><span>Recent activity</span><span>View all</span></div>
              <div className="rh-activity-row">
                <span className="rh-activity-row__icon"><FileCheck2 size={20} aria-hidden="true" /></span>
                <span><strong>May rent</strong><small>Evidence confirmed</small></span>
                <b>+1,000</b>
              </div>
              <div className="rh-activity-row">
                <span className="rh-activity-row__icon rh-activity-row__icon--event"><Ticket size={20} aria-hidden="true" /></span>
                <span><strong>Live event</strong><small>Points saving</small></span>
                <b>−£5</b>
              </div>
              <div className="rh-phone__nav"><span>Home</span><span>Rewards</span><span>Events</span></div>
            </div>
            <div className="rh-float-card rh-float-card--rent"><FileCheck2 size={22} aria-hidden="true" /><span><small>Rent confirmed</small><strong>+1,000 points</strong></span></div>
            <div className="rh-float-card rh-float-card--event"><CalendarHeart size={22} aria-hidden="true" /><span><small>Next experience</small><strong>Friday · Leeds</strong></span></div>
            <p className="rh-example-note">Illustrative example. Awards and event savings depend on eligibility and the final quote.</p>
          </div>
        </section>

        <section className="rh-proof" aria-label="Ways to use Accqui rewards">
          <div><Coffee aria-hidden="true" /><span><strong>Local rewards</strong><small>Offers close to home</small></span></div>
          <div><Ticket aria-hidden="true" /><span><strong>Event tickets</strong><small>£0 Accqui booking fee</small></span></div>
          <div><MapPinned aria-hidden="true" /><span><strong>Built for renters</strong><small>Different rent arrangements considered</small></span></div>
        </section>

        <section className="rh-section" id="how-it-works" aria-labelledby="how-heading">
          <div className="rh-section__head">
            <p className="rh-kicker">How it works</p>
            <h2 id="how-heading">Your rent can take you somewhere.</h2>
            <p>No new spending habit. Start with an eligible payment you already make.</p>
          </div>
          <div className="rh-steps">
            {steps.map(({ number, title, copy, icon: Icon }) => (
              <article key={number}>
                <div><span>{number}</span><Icon size={24} aria-hidden="true" /></div>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
          <Link className="rh-inline-cta" href="/rent-rewards">See how verification works <ArrowRight size={17} aria-hidden="true" /></Link>
        </section>

        <section className="rh-section rh-events" id="events" aria-labelledby="events-heading">
          <div className="rh-section__head rh-section__head--split">
            <div>
              <p className="rh-kicker">Tickets without the extra</p>
              <h2 id="events-heading">Why pay a booking fee? With Accqui, it’s £0.</h2>
            </div>
            <div>
              <p>Discover published events, apply eligible points and see the exact amount before paying. Accqui adds no booking fee at checkout.</p>
              <Link className="rh-inline-cta" href="/app/events">Find events with £0 booking fees <ArrowRight size={17} aria-hidden="true" /></Link>
            </div>
          </div>
          <HomepageEvents />
        </section>

        <section className="rh-section rh-evidence" aria-labelledby="evidence-heading">
          <div className="rh-evidence__copy">
            <p className="rh-kicker">Built around how rent is actually paid</p>
            <h2 id="evidence-heading">Your name does not have to be on every transfer.</h2>
            <p>Rent arrangements are not all the same. Accqui can consider different evidence routes without pretending every submission proves the same thing.</p>
            <Link className="rh-button rh-button--light" href="/auth/signup?next=/app/rent">Check your rent <ArrowRight size={18} aria-hidden="true" /></Link>
          </div>
          <div className="rh-evidence__list">
            <article><Building2 aria-hidden="true" /><div><h3>Landlord or agency</h3><p>Payment evidence matched to the rental arrangement and relevant month.</p></div></article>
            <article><Users aria-hidden="true" /><div><h3>Parent or sponsor</h3><p>Accommodation and payment evidence may connect the resident to rent paid on their behalf.</p></div></article>
            <article><Users aria-hidden="true" /><div><h3>Friend or housemate</h3><p>A contribution and the wider household payment may both be needed.</p></div></article>
            <article><BadgePoundSterling aria-hidden="true" /><div><h3>Prepaid accommodation</h3><p>Eligible prepaid periods can be evidenced without pretending each month was a new transfer.</p></div></article>
          </div>
        </section>

        <section className="rh-section rh-quote" aria-labelledby="quote-heading">
          <div className="rh-section__head">
            <p className="rh-kicker">A clear quote before payment</p>
            <h2 id="quote-heading">Know exactly what your points change.</h2>
          </div>
          <div className="rh-quote__panel">
            <div className="rh-quote__ticket">
              <span>Example event ticket</span>
              <strong>£24.00</strong>
              <small>Illustrative price</small>
            </div>
            <dl>
              <div><dt>Points requested</dt><dd>1,000</dd></div>
              <div><dt>Points accepted</dt><dd>1,000</dd></div>
              <div><dt>Ticket saving</dt><dd>− £5.00</dd></div>
              <div><dt>Booking fee</dt><dd>£0.00</dd></div>
              <div className="rh-quote__total"><dt>Amount to pay</dt><dd>£19.00</dd></div>
            </dl>
            <p><LockKeyhole size={16} aria-hidden="true" /> The live quote comes from the server and must be accepted before points are held or payment begins.</p>
          </div>
        </section>

        <section className="rh-section rh-difference" id="about" aria-labelledby="difference-heading">
          <div className="rh-section__head">
            <p className="rh-kicker">Why Accqui</p>
            <h2 id="difference-heading">Not another discount directory.</h2>
          </div>
          <div className="rh-difference__grid">
            <article><span>01</span><h3>Start with rent</h3><p>Rewards can begin with an eligible expense renters already have, rather than another purchase.</p></article>
            <article><span>02</span><h3>Useful nearby</h3><p>Use confirmed points with eligible local businesses and towards experiences.</p></article>
            <article><span>03</span><h3>Every point accounted for</h3><p>Awards, holds and redemptions are recorded in the authoritative Rewards ledger.</p></article>
            <article><span>04</span><h3>Free to join</h3><p>Renters do not pay a membership or booking fee to Accqui.</p></article>
          </div>
        </section>

        <section className="rh-section rh-trust" aria-labelledby="trust-heading">
          <div>
            <p className="rh-kicker">Trust before rewards</p>
            <h2 id="trust-heading">Your evidence is not a ticket to your private life.</h2>
          </div>
          <div>
            <p>Accqui asks for the information needed to assess a rent submission. Evidence is not shown to participating businesses, and a submission may be pending, need clearer evidence, be rejected or be identified as a duplicate.</p>
            <p>Points are not available before confirmation. Avoid uploading information that is not requested and read the Privacy notice before submitting.</p>
            <Link className="rh-inline-cta" href="/privacy">Read the Privacy notice <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
        </section>

        <section className="rh-partners" aria-labelledby="partners-heading">
          <div>
            <p className="rh-kicker">For local businesses and organisers</p>
            <h2 id="partners-heading">Bring renters through your door.</h2>
            <p>Create a funded offer, publish an event or explore an accommodation partnership. Accqui reviews every partner and keeps points authority out of the browser.</p>
          </div>
          <div className="rh-actions">
            <Link className="rh-button rh-button--light" href="/partners">For businesses</Link>
            <a className="rh-button rh-button--outline-light" href="mailto:partners@accqui.com?subject=Accqui%20partnership%20enquiry">Partner with Accqui</a>
          </div>
        </section>

        <section className="rh-section rh-faq" aria-labelledby="faq-heading">
          <div className="rh-section__head">
            <p className="rh-kicker">Questions, answered plainly</p>
            <h2 id="faq-heading">Before you join.</h2>
          </div>
          <div className="rh-faq__list">
            {faqs.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}<span aria-hidden="true">+</span></summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="rh-final" aria-labelledby="final-heading">
          <p className="rh-kicker">Accqui Rent Rewards</p>
          <h2 id="final-heading">Make your rent worth more.</h2>
          <p>Join free. Verify an eligible rent payment. See where your confirmed points can take you.</p>
          <div className="rh-actions">
            <Link className="rh-button rh-button--light" href="/auth/signup?next=/app">Join Accqui free <ArrowRight size={18} aria-hidden="true" /></Link>
            <Link className="rh-button rh-button--outline-light" href="/app/events">Book events · £0 fee</Link>
          </div>
        </section>
      </main>

      <footer className="rh-footer">
        <div className="rh-footer__brand">
          <Logo variant="wordmark" tone="paper" size="lg" href="/" ariaLabel="Accqui home" />
          <p>Rent Rewards and local experiences, built carefully for renters.</p>
        </div>
        <div>
          <h2>Explore</h2>
          <Link href="/rent-rewards">Rewards</Link>
          <Link href="/app/events">Events</Link>
          <Link href="#how-it-works">How it works</Link>
          <Link href="/partners">For businesses</Link>
        </div>
        <div>
          <h2>Company</h2>
          <a href="mailto:hello@accqui.com">Contact</a>
          <Link href="/careers">Careers</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </div>
        <div className="rh-footer__legal">
          <p>© 2026 Accqui</p>
          <p>Accqui Ltd · Leeds, UK</p>
          <a href="mailto:hello@accqui.com">hello@accqui.com</a>
        </div>
      </footer>
    </div>
  );
}
