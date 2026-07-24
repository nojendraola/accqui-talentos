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
// Live count: intentionally NOT a fabricated live-incrementing number — the
// "Real content only" house rule wins over the mockup's demo counter. The nav
// shows an honest, number-free label. To wire a real count, the integrator can
// make this an async Server Component and read it best-effort, e.g.
//   const { count } = await supabaseAdmin()
//     .from("waitlist").select("*", { count: "exact", head: true });
// then render `JOIN {count.toLocaleString()} RENTERS ON THE WAITLIST`.
export function WaitlistLanding() {
  return (
    <div className="dsgn-play wl">
      <div className="nav">
        <div className="brand">Accqui</div>
        <div className="count">JOIN THE RENTERS WAITLIST</div>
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
              waitlist and you&apos;re entered to{" "}
              <b>win free Diljit Dosanjh tickets</b>. Your honest review helps the
              next renter and tells us what to build first.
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
              <span className="dot"></span> Free ticket giveaway
            </span>
            <h3>Ready to vibe with Diljit?</h3>
            <p>Share your review, join the waitlist, and you&apos;re in the draw.</p>
            <a className="cbtn" href="#flow">
              Enter now &rarr;
            </a>
            <Link className="terms" href="/giveaway-terms">
              Read the giveaway terms &amp; conditions
            </Link>
            <span className="silh" aria-hidden="true">
              🎤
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
              🎤
            </div>
            <h3>Ready to vibe with Diljit?</h3>
            <p>
              Share your review, join the waitlist, and you&apos;re entered to win
              free tickets to see Diljit Dosanjh live.
            </p>
            <a className="give-a" href="#flow">
              Start my review &rarr;
            </a>
            <div className="give-terms">
              <Link href="/giveaway-terms">Full giveaway terms &amp; conditions</Link>
            </div>
          </div>
        </section>

        <footer>
          <span>© 2026 Accqui · Listening first.</span>
          <span>
            <Link href="/privacy">Privacy</Link> &nbsp;·&nbsp;{" "}
            <Link href="/giveaway-terms">Giveaway terms</Link> &nbsp;·&nbsp;{" "}
            <Link href="/home">See the full site &rarr;</Link>
          </span>
        </footer>
      </div>
    </div>
  );
}
