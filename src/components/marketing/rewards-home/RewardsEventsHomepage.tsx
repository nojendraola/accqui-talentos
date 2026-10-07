import { publicProductHref } from "@/lib/public-navigation";
import Link from "next/link";
import { Archivo } from "next/font/google";
import {
  ArrowDown,
  ArrowRight,
  Check,
  LockKeyhole,
  Ticket,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { HomepageEvents } from "./HomepageEvents";
import { HomeMotion, HomeNavigation, TicketExample } from "./HomeExperience";

const archivo = Archivo({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-accqui-home",
});

const faqs = [
  [
    "How do I earn rewards from my rent?",
    "Keep paying rent as usual. The approved policy is 1 point for each whole £1 of eligible confirmed rent, capped at 1,500 points per member per rent month. Awards require verification and feature availability in your account. Pending submissions are not spendable points; accepted awards are immediately spendable on available eligible rewards. Points are not cash, a rent refund or cash back.",
  ],
  [
    "Is Accqui free to join?",
    "Yes. Renters do not pay to join, earn Accqui Points or use an eligible reward. Accqui also charges £0 in event booking fees.",
  ],
  [
    "What if a parent or housemate pays the rent?",
    "You may still be eligible. We can consider rent paid through a housemate, by a parent or sponsor, or directly to student accommodation. We may ask for evidence connecting your share to the rental period and payment.",
  ],
  [
    "How do points work with event tickets?",
    "Ticket points are available only where a published event and its checkout explicitly offer them. If enabled, apply confirmed, available points and review the accepted saving and final cash price before confirming. Each event has its own minimum cash price. The ticket illustration is an example, not a promise of availability for any event.",
  ],
  [
    "Are booking fees really £0?",
    "Yes. Accqui adds no booking fee. Any points saving applies only where offered and accepted at checkout. You do not need to use points to get the £0 Accqui booking fee.",
  ],
  [
    "Do I need to connect my bank account?",
    "No. Rent verification currently uses the details and evidence you submit. Your evidence is not shown to participating businesses. Read our Privacy notice before uploading, and only include the information requested.",
  ],
] as const;

export function RewardsEventsHomepage() {
  return (
    <HomeMotion className={archivo.variable}>
      <a className="rh-skip" href="#main-content">
        Skip to content
      </a>
      <HomeNavigation />
      <main id="main-content">
        <section
          className="rh-hero rh-chapter"
          data-world-stage="0"
          aria-labelledby="rh-hero-title"
        >
          <div className="rh-hero__copy">
            <p className="rh-eyebrow">
              <span className="rh-status-dot" /> A return on the rent you
              already pay.
            </p>
            <h1 id="rh-hero-title">
              Rent paid.
              <br />
              <span>Life opens up.</span>
            </h1>
            <p className="rh-hero__lede">
              Your biggest monthly payment.
              <br />A new way to get something back.
            </p>
            <p className="rh-hero__detail">
              Earn points from eligible confirmed rent when available in your
              account. Explore local offers and published events; ticket points
              apply only where offered at checkout.
            </p>
            <div className="rh-actions">
              <Link className="rh-button" href={publicProductHref("rewards", "/auth/signup?next=/app")}>
                Join Accqui for free <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link className="rh-link" href="#how-it-works">
                Follow your rent <ArrowDown size={16} aria-hidden="true" />
              </Link>
            </div>
            <p className="rh-hero__assurance">
              <Check size={15} aria-hidden="true" /> Free to join. Same rent
              payment.
            </p>
          </div>
          <div className="rh-scene-caption">
            <span>01 / THE EVERYDAY</span>
            <p>
              It starts with the rent.
              <br />
              <strong>It doesn’t have to end there.</strong>
            </p>
          </div>
          <div className="rh-hero__bottom">
            <span>RENT → POINTS → POSSIBILITIES</span>
            <a href="#how-it-works">
              Scroll to see it unfold <ArrowDown size={15} aria-hidden="true" />
            </a>
          </div>
        </section>

        <section
          className="rh-section rh-how rh-chapter"
          id="how-it-works"
          data-world-stage="1"
          aria-labelledby="how-heading"
        >
          <div className="rh-scene-caption">
            <span>02 / THE SOMETHING BACK</span>
            <p>
              Not another payment.
              <br />
              <strong>More from the one you make.</strong>
            </p>
          </div>
          <div className="rh-how__copy">
            <p className="rh-kicker">YOUR RENT HAS MORE TO GIVE</p>
            <h2 id="how-heading" data-reveal>
              Same rent.
              <br />
              <span>New possibilities.</span>
            </h2>
            <ol className="rh-steps">
              <li data-reveal>
                <span>01</span>
                <div>
                  <h3>Pay rent as you do now.</h3>
                  <p>
                    Your landlord. Your usual payment method. Nothing to switch.
                  </p>
                </div>
              </li>
              <li data-reveal>
                <span>02</span>
                <div>
                  <h3>Get your rent confirmed.</h3>
                  <p>
                    When rent rewards are available in your account, submit the
                    requested details and evidence for automatic verification.
                    Only accepted eligible rent earns points.
                  </p>
                </div>
              </li>
              <li data-reveal>
                <span>03</span>
                <div>
                  <h3>Spend points on a little more life.</h3>
                  <p>
                    Check each offer’s terms and availability in your account.
                    Ticket points apply only where a published event and its
                    checkout offer them.
                  </p>
                </div>
              </li>
            </ol>
            <Link className="rh-inline-cta" href={publicProductHref("rewards", "/rent-rewards")}>
              Explore rent rewards <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <p className="rh-policy-note">
              Points, not cash withdrawals. Approved policy: 1 point per whole
              £1 of eligible confirmed rent, capped at 1,500 per member per rent
              month. Awards require verification and feature availability.
              Points are not a rent refund or cash back.
            </p>
          </div>
        </section>

        <section
          className="rh-section rh-possibilities rh-chapter"
          data-world-stage="2"
          aria-labelledby="possibilities-heading"
        >
          <div className="rh-possibilities__copy">
            <p className="rh-kicker">03 / THE GOOD PART</p>
            <h2 id="possibilities-heading" data-reveal>
              From paying
              <br />
              for your place.
              <br />
              <span>To being there.</span>
            </h2>
            <p>
              That night you talked about. The plans that finally leave the
              group chat. Where ticket points are offered at checkout, see any
              accepted saving before you pay.
            </p>
            <Link className="rh-inline-cta" href="#events">
              And the booking fee? <ArrowDown size={18} aria-hidden="true" />
            </Link>
            <div className="rh-reward-routes">
              <span>Or keep it closer to home.</span>
              <Link href={publicProductHref("rewards", "/rent-rewards#live-rewards")}>
                Explore local rewards{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="rh-scene-caption">
            <span>REWARDS WITH SOMEWHERE TO GO</span>
            <p>
              Your points. Your plans.
              <br />
              <strong>That’s the Accqui connection.</strong>
            </p>
          </div>
        </section>

        <section
          className="rh-events"
          id="events"
          data-world-stage="3"
          aria-labelledby="events-heading"
        >
          <div className="rh-events__topline">
            <span>ACCQUI EVENTS</span>
            <span>LESS AT CHECKOUT. MORE TO LOOK FORWARD TO.</span>
          </div>
          <div className="rh-events__intro rh-section">
            <div className="rh-events__copy" data-reveal>
              <p className="rh-fee-question">
                Your ticket price.
                <br />
                <span>No Accqui booking fee.</span>
              </p>
              <h2 id="events-heading">Why pay a booking fee?</h2>
              <p className="rh-events__zero">
                <span>
                  With Accqui,
                  <br />
                  it’s
                </span>
                <strong>
                  £0<span>.</span>
                </strong>
              </p>
              <p className="rh-events__description">
                Pay for the ticket, with £0 Accqui booking fee. Points can
                reduce the price only where offered and accepted at checkout.
              </p>
              <Link className="rh-button rh-button--mint" href={publicProductHref("main", "/events")}>
                Explore events <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <span className="rh-events__note">
                £0 Accqui booking fee. With or without points.
              </span>
            </div>
            <TicketExample />
          </div>
          <div className="rh-events__catalogue rh-section" data-reveal>
            <div className="rh-catalogue-heading">
              <h3>What’s on.</h3>
              <Link href={publicProductHref("main", "/events")}>
                All events <ArrowRight size={17} aria-hidden="true" />
              </Link>
            </div>
            <HomepageEvents />
          </div>
        </section>

        <section
          className="rh-section rh-local"
          aria-labelledby="local-heading"
        >
          <p className="rh-kicker">And closer to home</p>
          <div>
            <h2 id="local-heading" data-reveal>
              Not every reward
              <br />
              needs a big night out.
            </h2>
            <p>
              Renter Club is pre-launch. Its approved policy requires eligible
              confirmed rent before any offer redemption; standard offers then
              cost zero points, with no minimum balance. Check your account for feature
              availability and each offer’s terms.
            </p>
            <Link className="rh-inline-cta" href={publicProductHref("rewards", "/app/discover")}>
              Explore local rewards <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section
          className="rh-trust"
          id="about"
          aria-labelledby="trust-heading"
        >
          <div className="rh-section rh-trust__inner">
            <div data-reveal>
              <p className="rh-kicker">A fair exchange</p>
              <h2 id="trust-heading">
                Your rent.
                <br />
                Your rewards.
                <br />
                <span>Your business.</span>
              </h2>
            </div>
            <div className="rh-trust__items" data-reveal>
              <article>
                <LockKeyhole size={20} aria-hidden="true" />
                <div>
                  <h3>Evidence isn’t shared with businesses.</h3>
                  <p>
                    It’s used to assess your rent submission—not shown to
                    participating partners.
                  </p>
                </div>
              </article>
              <article>
                <Check size={20} aria-hidden="true" />
                <div>
                  <h3>Points you can account for.</h3>
                  <p>
                    Only accepted rent awards add confirmed points. Pending
                    submissions do not create spendable points. Check your
                    account for feature availability and points activity.
                  </p>
                </div>
              </article>
              <article>
                <Ticket size={20} aria-hidden="true" />
                <div>
                  <h3>No guessing at checkout.</h3>
                  <p>
                    See the ticket price and final cash amount before you book.
                    Points savings apply only where checkout offers and accepts
                    them.
                  </p>
                </div>
              </article>
              <Link className="rh-inline-cta" href="/privacy">
                Read our privacy notice{" "}
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>

        <section className="rh-section rh-faq" aria-labelledby="faq-heading">
          <div className="rh-section__head" data-reveal>
            <p className="rh-kicker">Before you join</p>
            <h2 id="faq-heading">
              Fair questions.
              <br />
              Straight answers.
            </h2>
            <a className="rh-inline-cta" href="mailto:hello@accqui.com">
              Ask us something else <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          <div className="rh-faq__list" data-reveal>
            {faqs.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <span aria-hidden="true">+</span>
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="rh-final" aria-labelledby="final-heading">
          <div className="rh-section rh-final__inner" data-reveal>
            <div>
              <p className="rh-kicker">Make the next payment count.</p>
              <h2 id="final-heading">
                You’ve paid the rent.
                <br />
                <span>Now make some plans.</span>
              </h2>
            </div>
            <div>
              <Link
                className="rh-button rh-button--mint"
                href={publicProductHref("rewards", "/auth/signup?next=/app")}
              >
                Join Accqui for free <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <p>Free to join. Pay rent as usual.</p>
            </div>
          </div>
        </section>
        <div className="rh-partners">
          <p>Own a local business or organise events?</p>
          <Link className="rh-inline-cta" href={publicProductHref("rewards", "/partners")}>
            Let’s work together <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </main>
      <footer className="rh-footer">
        <div className="rh-footer__top">
          <div className="rh-footer__brand">
            <Logo
              variant="wordmark"
              tone="paper"
              size="lg"
              ariaLabel="Accqui home"
            />
            <p>Rent paid. Plans made.</p>
          </div>
          <div>
            <h2>For renters</h2>
            <Link href={publicProductHref("rewards", "/rent-rewards")}>Rent rewards</Link>
            <Link href={publicProductHref("rewards", "/rent-rewards#live-rewards")}>Local rewards</Link>
            <Link href={publicProductHref("main", "/events")}>Events</Link>
          </div>
          <div>
            <h2>Accqui</h2>
            <Link href={publicProductHref("rewards", "/partners")}>For businesses</Link>
            <Link href={publicProductHref("careers", "/careers")}>Careers</Link>
            <a href="mailto:hello@accqui.com">Get in touch</a>
          </div>
          <div>
            <h2>The details</h2>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/legal">Rewards policy preview</Link>
            <Link href="/cookies">Cookie settings</Link>
            <Link href="/refunds">Refund information</Link>
            <Link href={publicProductHref("rewards", "/auth/signin?next=/app")}>Sign in</Link>
          </div>
        </div>
        <div className="rh-footer__bottom">
          <span>© {new Date().getFullYear()} Accqui Ltd.</span>
          <a
            href="https://www.pexels.com/photo/people-in-a-concert-during-night-time-11556737/"
            target="_blank"
            rel="noreferrer"
          >
            Photography: Zachary DeBottis / Pexels
          </a>
          <a href="#rh-hero-title">Back to top ↑</a>
        </div>
      </footer>
    </HomeMotion>
  );
}
