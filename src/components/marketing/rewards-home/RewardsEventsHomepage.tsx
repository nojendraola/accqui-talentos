import Image from "next/image";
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
import {
  HomeMotion,
  HomeNavigation,
  RewardsSculpture,
  TicketExample,
} from "./HomeExperience";

const archivo = Archivo({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-accqui-home",
});

const faqs = [
  [
    "How do I earn rewards from my rent?",
    "Keep paying rent as usual. Add the requested rent details and payment evidence to Accqui. Once your submission is confirmed as eligible, your Accqui Points are added to your account. Award amounts depend on the current reward policy.",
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
    "Apply your available points to an eligible ticket and see the saving before paying. Each event has its own minimum cash price, so points may cover part of the ticket rather than all of it. Your final price is shown before you confirm.",
  ],
  [
    "Are booking fees really £0?",
    "Yes. Accqui adds no booking fee. You pay the ticket price shown, less any accepted points saving. You do not need to use points to get the £0 Accqui booking fee.",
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
        <section className="rh-hero" aria-labelledby="rh-hero-title">
          <div className="rh-hero__copy">
            <p className="rh-eyebrow">
              <span className="rh-index">01 —</span> Rent rewards. Real life.
            </p>
            <h1 id="rh-hero-title">
              Rent paid.
              <br />
              <span>Plans made.</span>
            </h1>
            <p className="rh-hero__lede">
              You pay enough to live here.
              <br />
              Get something back for living a little.
            </p>
            <p className="rh-hero__detail">
              Earn Accqui Points on eligible rent. Use them for local rewards
              and event tickets—with £0 Accqui booking fees.
            </p>
            <div className="rh-actions">
              <Link className="rh-button" href="/auth/signup?next=/app">
                Join Accqui for free <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link className="rh-link" href="#how-it-works">
                See how it works <ArrowDown size={16} aria-hidden="true" />
              </Link>
            </div>
            <p className="rh-hero__assurance">
              <Check size={15} aria-hidden="true" /> Same rent payment. No
              membership fee.
            </p>
          </div>
          <figure className="rh-hero__image">
            <Image
              src="/accqui-nightlife.jpg"
              alt="People dancing together under the lights at an outdoor night event"
              fill
              sizes="(max-width: 800px) 100vw, 50vw"
              preload
            />
            <div className="rh-photo-heading" aria-hidden="true">
              Life beyond
              <br />
              the rent.
            </div>
            <figcaption>
              <span>For the “you had to be there” moments.</span>
              <a href="#events" aria-label="Explore Accqui's zero booking fee">
                <ArrowDown size={20} />
              </a>
            </figcaption>
          </figure>
        </section>
        <div
          className="rh-principle"
          aria-label="How Accqui connects rent to rewards"
        >
          <p>
            One payment you already make.
            <br />
            <strong>A few more reasons to go out.</strong>
          </p>
          <ol>
            <li>
              <span>01</span> Pay rent
            </li>
            <li>
              <ArrowRight aria-hidden="true" size={18} />
              <span>02</span> Earn points
            </li>
            <li>
              <ArrowRight aria-hidden="true" size={18} />
              <span>03</span> Make plans
            </li>
          </ol>
        </div>

        <section
          className="rh-section rh-how"
          id="how-it-works"
          aria-labelledby="how-heading"
        >
          <div className="rh-how__copy">
            <p className="rh-kicker">The rent-to-rewards part</p>
            <h2 id="how-heading" data-reveal>
              Keep your routine.
              <br />
              Change the return.
            </h2>
            <ol className="rh-steps">
              <li data-reveal>
                <span>01</span>
                <div>
                  <h3>Pay rent the way you do now.</h3>
                  <p>
                    Your landlord. Your usual payment method. Nothing to switch.
                  </p>
                </div>
              </li>
              <li data-reveal>
                <span>02</span>
                <div>
                  <h3>Show us it’s been paid.</h3>
                  <p>
                    Submit your rent details and the requested evidence.
                    Eligible submissions earn points once confirmed.
                  </p>
                </div>
              </li>
              <li data-reveal>
                <span>03</span>
                <div>
                  <h3>Put your points to work.</h3>
                  <p>
                    Use available points with local partners or towards eligible
                    event tickets. See the saving before you confirm.
                  </p>
                </div>
              </li>
            </ol>
            <Link className="rh-inline-cta" href="/rent-rewards">
              Explore rent rewards <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
          <div className="rh-how__visual">
            <div className="rh-visual-label">
              <span>THE ACCQUI CONNECTION</span>
              <span>RENT → REWARDS</span>
            </div>
            <RewardsSculpture />
            <div className="rh-visual-caption">
              <span>Your rent starts it.</span>
              <strong>You decide where it takes you.</strong>
            </div>
          </div>
          <div className="rh-arrangements">
            <p>
              <strong>Not every renter pays the same way.</strong> Housemates,
              parents, sponsors and student accommodation can be considered,
              with the right evidence.
            </p>
            <Link className="rh-inline-cta" href="/rent-rewards">
              Find your route <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section
          className="rh-events"
          id="events"
          aria-labelledby="events-heading"
        >
          <div className="rh-events__topline">
            <span>ACCQUI EVENTS</span>
            <span>LESS AT CHECKOUT. MORE TO LOOK FORWARD TO.</span>
          </div>
          <div className="rh-events__intro rh-section">
            <div className="rh-events__copy" data-reveal>
              <p className="rh-fee-question">
                £1.20 or £2.
                <br />
                <span>Just to book a ticket?</span>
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
                Pay for the ticket. Not the privilege of booking it. Use
                eligible points to bring the ticket price down, too.
              </p>
              <Link className="rh-button rh-button--mint" href="/app/events">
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
              <Link href="/app/events">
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
              Discover offers from participating local businesses. Use your
              confirmed points on the everyday things you enjoy.
            </p>
            <Link className="rh-inline-cta" href="/app/discover">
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
                    Rewards become available after confirmation. Follow your
                    points activity in your account.
                  </p>
                </div>
              </article>
              <article>
                <Ticket size={20} aria-hidden="true" />
                <div>
                  <h3>No guessing at checkout.</h3>
                  <p>
                    See accepted points, ticket savings and the final amount
                    before you book.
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
                href="/auth/signup?next=/app"
              >
                Join Accqui for free <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <p>Free to join. Pay rent as usual.</p>
            </div>
          </div>
        </section>
        <div className="rh-partners">
          <p>Own a local business or organise events?</p>
          <Link className="rh-inline-cta" href="/partners">
            Let’s work together <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </main>
      <footer className="rh-footer">
        <div className="rh-footer__top">
          <div className="rh-footer__brand">
            <Logo
              variant="wordmark"
              tone="ink"
              size="lg"
              ariaLabel="Accqui home"
            />
            <p>Rent paid. Plans made.</p>
          </div>
          <div>
            <h2>For renters</h2>
            <Link href="/rent-rewards">Rent rewards</Link>
            <Link href="/app/discover">Local rewards</Link>
            <Link href="/app/events">Events</Link>
          </div>
          <div>
            <h2>Accqui</h2>
            <Link href="/partners">For businesses</Link>
            <Link href="/careers">Careers</Link>
            <a href="mailto:hello@accqui.com">Get in touch</a>
          </div>
          <div>
            <h2>The details</h2>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/auth/signin?next=/app">Sign in</Link>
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
