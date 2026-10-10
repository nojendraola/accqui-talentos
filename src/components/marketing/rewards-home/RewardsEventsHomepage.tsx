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
    "The planned Accqui app credit model will award 5% of eligible verified rent, subject to earning limits. Pending proof does not create spendable credit. Credit is for approved discounts at participating businesses; it cannot be withdrawn or transferred and is not a loan.",
  ],
  [
    "Is Accqui free to join?",
    "Yes. Accqui is free for renters to join. Under the planned credit model, eligible rent credit has no joining charge; you pay the business the amount remaining after an approved discount. Accqui also charges £0 in event booking fees.",
  ],
  [
    "What if a parent or housemate pays the rent?",
    "You may still be eligible. We can consider rent paid through a housemate, by a parent or sponsor, or directly to student accommodation. We may ask for evidence connecting your share to the rental period and payment.",
  ],
  [
    "How long does membership last?",
    "Under the planned model, accepted current rent grants 30-day membership from verification. Unused credit stays visible but locked after expiry until eligible reverification. Accepted prepaid rent covers the approved rental dates, with credit released monthly.",
  ],
  [
    "Are booking fees really £0?",
    "Yes. Accqui adds no booking fee. Review the published event details and final price before booking.",
  ],
  [
    "Do I need to connect my bank account?",
    "No bank connection is planned for rent-credit verification. When available, submit requested rent details and evidence in the Accqui app. Your evidence is not shown to participating businesses. Read our Privacy notice before uploading, and only include the information requested.",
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
              <span className="rh-status-dot" /> Planned app credit · Launch pending.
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
              When launched, the app credit model will award 5% of eligible
              verified rent, subject to earning limits, for approved local discounts.
              Explore and book published events separately on the website, with £0 Accqui booking fee.
            </p>
            <div className="rh-actions">
              <Link className="rh-button" href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>
                Explore app information <ArrowRight size={18} aria-hidden="true" />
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
            <span>RENT → CREDIT → LOCAL SAVINGS</span>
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
                    Submit the requested details and proof in the Accqui app.
                    Only accepted eligible rent earns credit and membership.
                  </p>
                </div>
              </li>
              <li data-reveal>
                <span>03</span>
                <div>
                  <h3>Use credit for local discounts.</h3>
                  <p>
                    Check each offer’s terms and availability in the app.
                    See the price before paying the business; a completed
                    purchase records your actual saving.
                  </p>
                </div>
              </li>
            </ol>
            <Link className="rh-inline-cta" href={publicProductHref("rewards", "/rent-rewards")}>
              Explore rent rewards <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <p className="rh-policy-note">
              The planned model will award 5% of eligible verified rent, subject to
              earning limits. Credit funds approved partner discounts and cannot
              be withdrawn or transferred. It is not a loan or a cash rent refund.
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
              group chat. Explore published events and review the ticket price
              before booking, with £0 Accqui booking fee.
            </p>
            <Link className="rh-inline-cta" href="#events">
              And the booking fee? <ArrowDown size={18} aria-hidden="true" />
            </Link>
            <div className="rh-reward-routes">
              <span>Or keep it closer to home.</span>
              <Link href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>
                Explore local rewards{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="rh-scene-caption">
            <span>REWARDS WITH SOMEWHERE TO GO</span>
            <p>
              Your credit. Your local plans.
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
                Book on the Accqui website, with £0 Accqui booking fee.
                Review the final ticket price before booking.
              </p>
              <Link className="rh-button rh-button--mint" href={publicProductHref("main", "/events")}>
                Explore events <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <span className="rh-events__note">
                £0 Accqui booking fee.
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
              When app credit launches, approved partner discounts will consume
              the same amount of credit as the saving.
              A partner-approved welcome benefit, if offered, could be used before
              rent verification after your confirmation and a completed qualifying purchase.
            </p>
            <Link className="rh-inline-cta" href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>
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
                  <h3>Credit you can account for.</h3>
                  <p>
                    The planned app model separates available, locked and upcoming credit
                    from actual savings. Pending proof earns nothing until
                    accepted, and the same rent period cannot earn twice.
                  </p>
                </div>
              </article>
              <article>
                <Ticket size={20} aria-hidden="true" />
                <div>
                  <h3>No guessing at checkout.</h3>
                  <p>
                    For planned partner checkout, see the discount and amount payable
                    before paying. Credit is consumed and savings recorded
                    only after staff confirms payment.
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
                href={publicProductHref("rewards", "/rent-rewards#get-the-app")}
              >
                Explore app information <ArrowRight size={18} aria-hidden="true" />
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
            <Link href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>Local rewards</Link>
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
            <Link href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>App availability</Link>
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
