import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";

// Pure marketing copy — ISR every hour is more than fresh enough.
export const revalidate = 3600;

export const metadata: Metadata = buildMetadata({
  title: "Help build Accqui",
  description:
    "Apply for a role, contribute to a project, or join the Accqui community. One question at a time, 25–35 minutes — auto-saved, so you can leave and come back.",
  path: "/join",
});

export default function JoinLandingPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main" className="play-join">

        {/* HERO */}
        <div className="play-join__hero">
          <div className="play-join__kicker">Coming · Leeds · 2026</div>
          <h1 className="play-join__h1">
            Help us build the tools{" "}
            <span className="play-join__h1-accent">renting deserves.</span>
          </h1>
          <p className="play-join__standfirst">
            Eleven million people rent privately in the UK. The tools they
            deserve don&apos;t exist yet. We&apos;re building them — and we&apos;re
            looking for the people who&apos;ll build alongside us.
          </p>
          <div className="play-join__cta-row">
            <Link href="/join/apply" className="play-btn play-btn-primary">
              Start your application{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
            {/* Direct to /auth/signin (with ?next=) so users land on the
                sign-in form without the invisible /portal → /auth/signin
                redirect bounce. */}
            <Link href="/auth/signin?next=/portal" className="play-btn play-btn-ghost">
              Sign in to your portal
            </Link>
          </div>
          {/* Reverse door: renters land here from search and socials looking
              for the product. Route them to the waitlist before the builder
              copy starts. Footnote class wins the cascade (later in join.css)
              for size/colour and styles the link; standfirst supplies the
              margin-top the Tailwind preflight would otherwise zero. */}
          <p className="play-join__standfirst play-join__footnote">
            Renting, and here for the product?{" "}
            <Link href="/#join">You want the waitlist →</Link>
          </p>
        </div>

        {/* WAYS TO GET INVOLVED */}
        <div className="play-join__paths">
          <div className="play-join__roles-head">
            <div className="play-eyebrow">Four ways to join</div>
            <h2 className="play-join__roles-h2">
              Different paths in.<br />
              Same problem we&apos;re here for.
            </h2>
          </div>
          {/* Each path card is a real <Link> — they looked clickable (hover
              lift + CTA arrow styles) but were dead <div>s before. */}
          <div className="play-join__paths-grid">
            <Link href="/join/apply" className="play-join__path play-join__path--blue">
              <div className="play-join__path-num">1</div>
              <h3 className="play-join__path-title">Apply for a role</h3>
              <p className="play-join__path-body">
                Engineering, design, content, ops, research, community, partnerships — full-time and intern roles.
              </p>
              <span className="play-join__path-cta">Start your application</span>
            </Link>
            <Link href="/join/apply" className="play-join__path play-join__path--coral">
              <div className="play-join__path-num">2</div>
              <h3 className="play-join__path-title">Become a contributor</h3>
              <p className="play-join__path-body">
                Project-based work for those who want to ship something specific without joining full-time.
              </p>
              <span className="play-join__path-cta">Apply as a contributor</span>
            </Link>
            {/* Builders don't beta-test; renters do — this card is the
                renter's door out of the builder journey. */}
            <Link href="/#join" className="play-join__path play-join__path--lime">
              <div className="play-join__path-num">3</div>
              <h3 className="play-join__path-title">Test it as a renter</h3>
              <p className="play-join__path-body">
                The beta runs through the waitlist, Leeds first.
              </p>
              <span className="play-join__path-cta">Join the waitlist</span>
            </Link>
            <Link href="/community" className="play-join__path">
              <div className="play-join__path-num">4</div>
              <h3 className="play-join__path-title">Be a community member</h3>
              <p className="play-join__path-body">
                Share your renting stories, vote on features, attend events. The lightest commitment, still hugely valuable.
              </p>
              <span className="play-join__path-cta">Visit the community</span>
            </Link>
          </div>
        </div>

        {/* ROLES / TRUTH LAYER */}
        <div className="play-join__roles">
          <div className="play-join__roles-head">
            <div className="play-eyebrow">Why this exists</div>
            <h2 className="play-join__roles-h2">
              Renting should feel like staying somewhere considered — not fighting for what&apos;s already yours.
            </h2>
            <p className="play-join__roles-lede">
              Accqui is building tenant-protection tools for UK renters, launching in Leeds in 2026. Joining means helping build them.
            </p>
          </div>
          <div className="play-join__role-grid">
            <div className="play-join__role">
              <div className="play-join__role-dot" />
              One question — At a time
            </div>
            <div className="play-join__role">
              <div className="play-join__role-dot" />
              25–35 min — Worth doing properly
            </div>
            <div className="play-join__role">
              <div className="play-join__role-dot" />
              Auto-saved — Leave &amp; come back
            </div>
            <div className="play-join__role play-join__role--coral">
              <div className="play-join__role-dot" />
              Every application — Read by a person
            </div>
          </div>
        </div>

        {/* WHAT HAPPENS NEXT — deliberately modest, true at deploy: a person
            reads every application, and the decision emails ship in this
            sprint. No response-time promises beyond "days, not hours". */}
        <div className="play-join__paths">
          <div className="play-eyebrow">What happens next</div>
          <div className="play-join__paths-grid">
            {[
              [
                "You submit",
                "One question at a time, auto-saved as you go. Send it when it's done.",
              ],
              [
                "A person reads it",
                "Properly — which takes days, not hours.",
              ],
              [
                "You get an answer",
                "Whatever it is. Silence isn't a status here.",
              ],
            ].map(([title, body], i) => {
              const num = String(i + 1).padStart(2, "0");
              return (
                <div
                  key={title}
                  className="play-join__path play-join__path--hairline"
                >
                  <div className="play-join__path-num play-join__path-num--mono">
                    {num}
                  </div>
                  <h3 className="play-join__path-title">{title}</h3>
                  <p className="play-join__path-body">{body}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* CTA */}
        <div className="play-join__hero play-join__hero--center">
          <h2 className="play-join__roles-h2">Ready?</h2>
          <div className="play-join__cta-row play-join__cta-row--center">
            <Link href="/join/apply" className="play-btn play-btn-primary">
              Start your application{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
          </div>
          <p className="play-join__meta">
            One question at a time · 25–35 minutes done properly · auto-saved,
            so you can leave and come back
          </p>
        </div>

      </main>
    </div>
  );
}
