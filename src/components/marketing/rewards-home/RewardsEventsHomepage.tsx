import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  Check,
  Coffee,
  FileCheck2,
  House,
  LockKeyhole,
  MapPin,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { HomepageEvents } from "./HomepageEvents";
import {
  HomeMotion,
  HomeNavigation,
  RewardsSculpture,
  TicketExample,
} from "./HomeExperience";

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
    <HomeMotion>
      <a className="rh-skip" href="#main-content">
        Skip to content
      </a>
      <div className="rh-announcement">
        <span>Meet your rent’s rewarding side.</span>
        <Link href="#events">
          Event booking fees? £0. <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
      <HomeNavigation />
      <main id="main-content">
        <section className="rh-hero" aria-labelledby="rh-hero-title">
          <div className="rh-hero__copy">
            <p className="rh-eyebrow">
              <span /> A little more from life at home
            </p>
            <h1 id="rh-hero-title">
              Your rent.
              <br />
              More <em>possibilities.</em>
            </h1>
            <p className="rh-hero__lede">
              You already pay rent. Make it the start of something good. Earn
              Accqui Points from eligible payments and put them towards local
              rewards and your next night out.
            </p>
            <div className="rh-actions">
              <Link className="rh-button" href="/auth/signup?next=/app">
                Find your rewarding side{" "}
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link className="rh-link" href="#how-it-works">
                How it works <ArrowDown size={16} aria-hidden="true" />
              </Link>
            </div>
            <div className="rh-hero__assurance">
              <span>
                <Check size={14} aria-hidden="true" /> Free to join
              </span>
              <span>
                <Check size={14} aria-hidden="true" /> Pay rent as usual
              </span>
            </div>
          </div>
          <RewardsSculpture />
          <div className="rh-hero__foot">
            <span>THE EVERYDAY, WITH A LITTLE EXTRA.</span>
            <span>
              Rent <span aria-hidden="true">↗</span> Rewards{" "}
              <span aria-hidden="true">↗</span> Experiences
            </span>
            <a
              href="#possibilities"
              aria-label="Explore what you can do with Accqui"
            >
              <ArrowDown size={19} />
            </a>
          </div>
        </section>
        <div className="rh-value-strip" aria-label="Membership benefits">
          <span>
            <House size={19} aria-hidden="true" /> Same rent. More possibility.
          </span>
          <span>
            <Sparkles size={19} aria-hidden="true" /> Rewards that fit your
            life.
          </span>
          <span>
            <Ticket size={19} aria-hidden="true" /> Events. Zero booking fees.
          </span>
        </div>
        <section
          className="rh-section rh-possibilities"
          id="possibilities"
          aria-labelledby="possibilities-title"
        >
          <div className="rh-section__head rh-section__head--split" data-reveal>
            <div>
              <p className="rh-kicker">01 / The Accqui effect</p>
              <h2 id="possibilities-title">
                From your front door.
                <br />
                <em>To a little more.</em>
              </h2>
            </div>
            <p>
              Make room for the things you enjoy. Your confirmed rent rewards
              can take you beyond the everyday.
            </p>
          </div>
          <div className="rh-benefit-grid">
            <article className="rh-benefit rh-benefit--rent" data-reveal>
              <div className="rh-benefit__top">
                <span>IT STARTS AT HOME</span>
                <House size={19} aria-hidden="true" />
              </div>
              <div className="rh-rent-art" aria-hidden="true">
                <div className="rh-house">
                  <div className="rh-house__roof" />
                  <div className="rh-house__wall">
                    <i />
                    <i />
                    <b />
                  </div>
                </div>
                <div className="rh-rent-receipt">
                  <span>
                    <Check size={13} /> Rent confirmed
                  </span>
                  <strong>
                    A rewarding
                    <br />
                    place to start.
                  </strong>
                  <div />
                  <div />
                </div>
              </div>
              <div className="rh-benefit__copy">
                <h3>
                  Your biggest regular expense.
                  <br />A new kind of upside.
                </h3>
                <p>
                  Submit evidence of eligible rent. Get points once it’s
                  confirmed. Keep paying the way you do today.
                </p>
                <Link className="rh-inline-cta" href="/rent-rewards">
                  Discover rent rewards{" "}
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </article>
            <article className="rh-benefit rh-benefit--local" data-reveal>
              <div className="rh-benefit__top">
                <span>A LITTLE CLOSER TO HOME</span>
                <MapPin size={19} aria-hidden="true" />
              </div>
              <div className="rh-coffee-art" aria-hidden="true">
                <div className="rh-coffee-orbit" />
                <div className="rh-coffee-cup">
                  <div className="rh-coffee-lid" />
                  <span>
                    good
                    <br />
                    <em>things.</em>
                  </span>
                </div>
                <span className="rh-art-note">
                  <Coffee size={15} /> Your neighbourhood, rewarded
                </span>
              </div>
              <div className="rh-benefit__copy">
                <h3>
                  Good places.
                  <br />
                  Even better reasons to go.
                </h3>
                <p>
                  Discover eligible offers from local partners and use your
                  confirmed points on something you’ll enjoy.
                </p>
                <Link className="rh-inline-cta" href="/app/discover">
                  Explore local rewards{" "}
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </article>
          </div>
        </section>
        <section
          className="rh-events"
          id="events"
          aria-labelledby="events-heading"
        >
          <div className="rh-events__intro rh-section">
            <div className="rh-events__copy" data-reveal>
              <p className="rh-kicker">02 / More night out. Less checkout.</p>
              <h2 id="events-heading">
                The good kind
                <br />
                of <em>zero.</em>
              </h2>
              <p className="rh-events__statement">
                Why pay a booking fee?
                <br />
                With Accqui, it’s <strong>£0.</strong>
              </p>
              <p>
                Keep the extra for your night out. Find your next event, put
                eligible points towards your ticket, and pay no Accqui booking
                fee.
              </p>
              <Link className="rh-button rh-button--mint" href="/app/events">
                Explore events <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <span className="rh-events__note">
                £0 booking fee. With or without points.
              </span>
            </div>
            <TicketExample />
          </div>
          <div className="rh-events__catalogue rh-section" data-reveal>
            <div className="rh-catalogue-heading">
              <h3>Your next plan starts here.</h3>
              <span>
                Discover Accqui Events{" "}
                <ArrowDown size={15} aria-hidden="true" />
              </span>
            </div>
            <HomepageEvents />
          </div>
          <div className="rh-events__signature" aria-hidden="true">
            GOOD TIMES. ZERO FEES.
          </div>
        </section>
        <section
          className="rh-section rh-how"
          id="how-it-works"
          aria-labelledby="how-heading"
        >
          <div className="rh-section__head rh-section__head--split" data-reveal>
            <div>
              <p className="rh-kicker">03 / Effort, kept to a minimum</p>
              <h2 id="how-heading">
                A familiar payment.
                <br />
                <em>A better possibility.</em>
              </h2>
            </div>
            <Link className="rh-inline-cta" href="/auth/signup?next=/app">
              Let’s get you started <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <div className="rh-steps">
            {[
              {
                number: "01",
                icon: House,
                title: "Pay rent. As usual.",
                copy: "Your landlord, your payment method, your routine. None of that needs to change.",
              },
              {
                number: "02",
                icon: FileCheck2,
                title: "Show it. Get rewarded.",
                copy: "Add your rent details and the evidence requested. Eligible submissions earn points after confirmation.",
              },
              {
                number: "03",
                icon: Sparkles,
                title: "Go make a little more of it.",
                copy: "Use available points with local partners or towards eligible event tickets. See the saving before you confirm.",
              },
            ].map(({ number, icon: Icon, title, copy }) => (
              <article key={number} data-reveal>
                <div>
                  <span>{number}</span>
                  <Icon size={23} aria-hidden="true" />
                </div>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
          <div className="rh-arrangements" data-reveal>
            <Users size={25} aria-hidden="true" />
            <div>
              <h3>Rent doesn’t look the same for everyone.</h3>
              <p>
                Paying a housemate? Supported by a parent? In student
                accommodation? Different arrangements can be considered, with
                the right evidence.
              </p>
            </div>
            <Link className="rh-inline-cta" href="/rent-rewards">
              Find your way <ArrowRight size={16} aria-hidden="true" />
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
              <p className="rh-kicker">Thoughtful by design</p>
              <h2 id="trust-heading">
                Your rewards.
                <br />
                <em>Your peace of mind.</em>
              </h2>
              <p>
                Clear prices, considered privacy, and rewards you can
                understand. The details matter to us, too.
              </p>
            </div>
            <div className="rh-trust__items" data-reveal>
              <article>
                <LockKeyhole size={21} aria-hidden="true" />
                <div>
                  <h3>Your evidence stays private</h3>
                  <p>
                    Rent evidence is used to assess your submission. It isn’t
                    shared with participating businesses.
                  </p>
                </div>
              </article>
              <article>
                <ShieldCheck size={21} aria-hidden="true" />
                <div>
                  <h3>Confirmed means confirmed</h3>
                  <p>
                    Points become available after your eligible submission is
                    confirmed. You can follow your activity in your account.
                  </p>
                </div>
              </article>
              <article>
                <Ticket size={21} aria-hidden="true" />
                <div>
                  <h3>The price, before you pay</h3>
                  <p>
                    See your accepted points, ticket saving, and final amount
                    before confirming a booking.
                  </p>
                </div>
              </article>
              <Link className="rh-inline-cta" href="/privacy">
                Our approach to privacy{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
        <section className="rh-section rh-faq" aria-labelledby="faq-heading">
          <div className="rh-section__head" data-reveal>
            <p className="rh-kicker">A few good questions</p>
            <h2 id="faq-heading">
              Glad <em>you asked.</em>
            </h2>
            <p>
              Something else on your mind?
              <br />
              <a className="rh-inline-cta" href="mailto:hello@accqui.com">
                Say hello <ArrowRight size={15} aria-hidden="true" />
              </a>
            </p>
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
          <div className="rh-final__rings" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div data-reveal>
            <p className="rh-kicker">Home is only the beginning</p>
            <h2 id="final-heading">
              Same rent.
              <br />
              <em>More life.</em>
            </h2>
            <p>
              Your next good thing could start with a payment you already make.
            </p>
            <Link
              className="rh-button rh-button--mint"
              href="/auth/signup?next=/app"
            >
              Join Accqui for free <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <span>No membership fee. Just more possibility.</span>
          </div>
        </section>
        <div className="rh-partners">
          <div>
            <span>GOOD FOR THE NEIGHBOURHOOD, TOO.</span>
            <h2>Own a business or bring people together?</h2>
          </div>
          <Link className="rh-inline-cta" href="/partners">
            Partner with Accqui <ArrowRight size={18} aria-hidden="true" />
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
            <p>
              A little more from the place
              <br />
              you call home.
            </p>
          </div>
          <div>
            <h2>Make more of it</h2>
            <Link href="/rent-rewards">Rent rewards</Link>
            <Link href="/app/discover">Local rewards</Link>
            <Link href="/app/events">Events</Link>
            <Link href="/partners">For businesses</Link>
          </div>
          <div>
            <h2>Get to know us</h2>
            <Link href="#about">About Accqui</Link>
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
          <span>Made for renters. Built in Leeds.</span>
          <a href="#rh-hero-title">Back to the good stuff ↑</a>
        </div>
      </footer>
    </HomeMotion>
  );
}
