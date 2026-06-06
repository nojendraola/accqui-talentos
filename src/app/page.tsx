import type { Metadata } from "next";
import Link from "next/link";
import { MarketingNav } from "@/components/marketing/MarketingNav";
import { WaitlistForm } from "@/components/marketing/WaitlistForm";
import "./marketing.css";

export const metadata: Metadata = {
  title: "Accqui — Renting in Britain is broken. We're fixing it.",
  description:
    "A movement, a method, and a tool — for the eleven million UK tenants who deserve better. Document your move-in, draft the letters that work, keep your tenancy on the record. Coming to Leeds, 2026.",
  openGraph: {
    title: "Accqui — Renting in Britain is broken. We're fixing it.",
    description: "A movement, a method, and a tool for UK tenants. Coming to Leeds, 2026.",
    type: "website",
    locale: "en_GB",
    siteName: "Accqui",
  },
};

export default function Home() {
  return (
    <div className="marketing-root">
      <MarketingNav />

      <section className="hero">
        <div className="wrap">
          <div className="hero-tag">Coming · Leeds · 2026</div>
          <h1>
            Renting in Britain is <span className="strike">broken</span>.
            <br />
            We&apos;re <span className="italic rust">fixing it.</span>
          </h1>
          <p className="stand">
            A movement, a method, and a tool — for the eleven million UK tenants
            who deserve better than they&apos;ve been given. Calm in the face of
            chaos. Receipts for everything. Dignity, restored.
          </p>
          <div className="hero-cta-row">
            <Link href="/join/apply" className="btn btn-ink">
              Apply to join →
            </Link>
            <a href="#join" className="btn btn-outline">
              Or just join the list
            </a>
          </div>
          <div className="hero-meta">
            <span>
              <span className="num">11M</span> UK tenants
            </span>
            <span>
              <span className="num">£5.5bn</span> in deposits
            </span>
            <span>
              <span className="num">1%</span> ever disputed
            </span>
          </div>
        </div>
      </section>

      <section className="philosophy" id="philosophy">
        <div className="wrap">
          <div className="philosophy-label">The manifesto</div>
          <p className="philosophy-text">
            Renting should feel like staying somewhere{" "}
            <span className="italic">considered</span> — not{" "}
            <span className="italic">fighting</span> for what&apos;s already
            yours. We&apos;re building the experience renters deserve. Not in
            five years. <span className="italic">Now.</span>
          </p>
          <div className="philosophy-sign">— Accqui · est. 2026 · Leeds</div>
        </div>
      </section>

      <section className="voices">
        <div className="wrap">
          <div className="section-head">
            <div className="section-eyebrow">Testimony</div>
            <h2 className="section-h2">
              For years, renters have been telling us the{" "}
              <span className="italic">same</span> stories.
            </h2>
          </div>
          <div className="voices-grid">
            {[
              ["Boiler · Mumsnet", "\"Boiler's been broken three weeks. They said wear a jumper.\"", "UK tenant · 2024"],
              ["Deposit · Reddit", "\"£600 for professional cleaning. The flat was already clean.\"", "UK tenant · 2025"],
              ["Repairs · MSE", "\"Asked for repairs. Got an eviction notice the next week.\"", "UK tenant · 2024"],
              ["Mould · Mumsnet", "\"Mould everywhere. They said it was because I dry clothes inside.\"", "UK tenant · 2024"],
              ["Referencing · Trustpilot", "\"Failed referencing. Nobody will explain why. Deposit's gone.\"", "UK tenant · 2025"],
              ["Silence · Reddit", "\"The agent stopped replying. I don't know what to do.\"", "UK tenant · 2025"],
            ].map(([marker, quote, src]) => (
              <div className="voice" key={marker}>
                <div>
                  <div className="voice-marker">{marker}</div>
                  <div className="voice-quote">{quote}</div>
                </div>
                <div className="voice-src">{src}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="features" id="product">
        <div className="wrap">
          <div className="section-head">
            <div className="section-eyebrow">The toolkit</div>
            <h2 className="section-h2">
              Six tools. One <span className="italic">whole tenancy.</span>
            </h2>
          </div>
          <div className="features-grid">
            {[
              ["01", ["Move-in,", "documented."], "\"Proof of every wall, floor, and meter.\"", "A guided ten-minute walkthrough. Timestamped photos. Beautifully exported.", "Launching 2026 · Free"],
              ["02", ["Letters that", "work."], "\"The response that lands.\"", "Cited, dated, structured correspondence for deductions, repairs, disputes.", "Summer 2026"],
              ["03", ["Deadlines,", "tracked."], "\"We start the clock for you.\"", "Every clock the rental system runs — quietly monitored.", "Autumn 2026"],
              ["04", ["Notice,", "understood."], "\"We check it's valid before you pack.\"", "When a notice arrives, we read it carefully. We check it's valid.", "Late 2026"],
              ["05", ["Your tenancy,", "remembered."], "\"Yours, across every home.\"", "A private record of every home you've lived in. Never sold.", "2027"],
              ["06", ["When all else", "fails."], "\"We help you escalate properly.\"", "The right next steps — calmly, carefully, with everything documented.", "2027"],
            ].map(([num, [line1, line2], scenario, body, stage]) => (
              <div className="feature" key={num as string}>
                <div className="num">{num}</div>
                <h3>
                  {line1}
                  <br />
                  <span className="italic">{line2}</span>
                </h3>
                <div className="scenario">{scenario}</div>
                <p>{body}</p>
                <div className="stage">{stage}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="showcase">
        <div className="showcase-inner">
          <div className="showcase-photo"></div>
          <div className="showcase-text">
            <div className="eyebrow">Available first</div>
            <h2>
              Ten quiet minutes that{" "}
              <span className="italic">change everything.</span>
            </h2>
            <p>
              Move-in day is the only moment in a tenancy where you have nothing
              to prove and everything to capture. We&apos;ve made that moment count.
            </p>
            <ul>
              <li>Guided room-by-room walkthrough</li>
              <li>Timestamped, cryptographically sealed</li>
              <li>Meter readings against your address</li>
              <li>Housemates contribute by code</li>
              <li>Delivered as a beautifully composed record</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="how" id="how">
        <div className="wrap">
          <div className="section-head">
            <div className="section-eyebrow">How it works</div>
            <h2 className="section-h2">
              Considered, in <span className="italic">every detail.</span>
            </h2>
          </div>
          <p className="how-lede">
            No accounts. No subscriptions. No paywalls. Open Accqui when you
            need it — leave it when you don&apos;t. Like a beautifully made tool,
            sitting quietly on a shelf, ready.
          </p>
          <div className="how-grid">
            {[
              ["01", ["Begin with", "your home."], "Enter your address. Choose your moment — a viewing, a move-in, a dispute."],
              ["02", ["We do the", "careful work."], "Drafting, capturing, tracking — we handle the precision while you stay in the moment."],
              ["03", ["You stay", "informed."], "A single gentle email when something needs your attention. No anxiety."],
              ["04", ["We help you", "move forward."], "If a landlord ignores you, we walk you through the next right step."],
            ].map(([n, [line1, line2], body]) => (
              <div className="how-step" key={n as string}>
                <div className="n">{n}</div>
                <h4>
                  {line1}{" "}
                  <span className="italic">{line2}</span>
                </h4>
                <p>{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="trust">
        <div className="wrap">
          <h2>
            The scale of what&apos;s at stake — and the{" "}
            <span className="italic">absence</span> of anyone doing anything about
            it.
          </h2>
          <div className="trust-grid">
            <div className="fig">
              <div className="num">
                £5.5<span className="small">bn</span>
              </div>
              <div className="lbl">
                in UK rental deposits sit in protected schemes. Only one per cent
                gets formally disputed each year.
              </div>
              <div className="src">TDS · 2024</div>
            </div>
            <div className="fig">
              <div className="num">
                814<span className="small">k</span>
              </div>
              <div className="lbl">
                UK renters at risk of losing their homes last winter — one in ten
                of everyone privately renting.
              </div>
              <div className="src">Shelter · 2024</div>
            </div>
            <div className="fig">
              <div className="num">
                22<span className="small">%</span>
              </div>
              <div className="lbl">
                of UK private rented homes fail the Decent Homes Standard, often
                without their tenants knowing.
              </div>
              <div className="src">English Housing Survey · 2024</div>
            </div>
          </div>
        </div>
      </section>

      <section className="founder">
        <div className="wrap">
          <div className="founder-grid">
            <div className="founder-photo">O</div>
            <div className="founder-letter">
              <div className="eyebrow-sm">From the founder</div>
              <p className="q">
                <em>
                  &quot;They said wear a jumper. £600 for cleaning. Asked for
                  repairs — got an eviction notice the next week.&quot;
                </em>
              </p>
              <p className="body">
                These are the stories I read every day, and the stories I lived
                myself. Accqui exists because UK renters deserve the calm,
                considered tools every other industry takes for granted.
                We&apos;re not promising to fix renting — only to give you the
                most carefully-made set of instruments any tenant in this
                country has ever had.
              </p>
              <div className="signoff">
                <span className="signoff-name">Ola</span>
                <span className="signoff-role">Founder · Leeds</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="cta" id="join">
        <div className="wrap">
          <h2>
            Renting,
            <br />
            <span className="italic">on the record.</span>
          </h2>
          <p>
            Join the early access list. We&apos;ll write to you the moment Accqui
            opens in your city.
          </p>
          <WaitlistForm />
          <div style={{ marginTop: 32 }}>
            <Link
              href="/join/apply"
              className="btn"
              style={{
                background: "var(--brand-cream)",
                color: "var(--brand-ink)",
                padding: "16px 30px",
                border: "2px solid var(--brand-cream)",
              }}
            >
              Or apply for a role →
            </Link>
          </div>
        </div>
      </section>

      <footer className="footer">
        <div className="wrap">
          <div className="foot-grid">
            <div>
              <div className="b">
                Accqui<span>.</span>
              </div>
              <p>
                A calmer, clearer way to rent. Built for tenants, made in Leeds,
                designed with care.
              </p>
            </div>
            <div>
              <h5>The tools</h5>
              <a href="#product">Features</a>
              <a href="#how">How it works</a>
              <a href="#join">Early access</a>
            </div>
            <div>
              <h5>Join us</h5>
              <Link href="/join/apply">Apply for a role</Link>
              <Link href="/beta">Beta programme</Link>
              <Link href="/feedback">Feature requests</Link>
              <Link href="/community">Community</Link>
              <Link href="/portal">Application portal</Link>
            </div>
            <div>
              <h5>Company</h5>
              <a href="mailto:hello@accqui.com">Contact</a>
              <a href="#">Press</a>
              <Link href="/privacy">Privacy</Link>
            </div>
          </div>
          <div className="foot-bottom">
            <span>
              © 2026 Accqui · Leeds · A drafting tool, not legal advice
            </span>
            <span>hello@accqui.com</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
