import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Join the movement",
  description:
    "Apply, contribute, beta-test, or join the Accqui community. Five minutes to join — a lifetime of better renting.",
};

export default function JoinLandingPage() {
  return (
    <main className="flex-1">
      {/* HERO */}
      <section className="border-b-[3px] border-[var(--brand-ink)] px-6 py-24 md:py-32">
        <div className="max-w-5xl mx-auto">
          <div className="inline-block text-xs font-bold uppercase tracking-[0.22em] bg-[var(--brand-rust)] text-[var(--brand-cream)] px-4 py-2 mb-8">
            Coming · Leeds · 2026
          </div>
          <h1
            className="text-[clamp(48px,8vw,128px)] leading-[0.92] tracking-[-0.025em] mb-8"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            Help us fix renting in
            <br />
            <span style={{ color: "var(--brand-rust)" }} className="italic">
              Britain.
            </span>
          </h1>
          <p
            className="text-xl md:text-2xl font-medium leading-snug max-w-3xl mb-12"
            style={{ color: "var(--brand-ink)" }}
          >
            Eleven million people rent privately in the UK. The tools they
            deserve don&apos;t exist yet. We&apos;re building them — and we&apos;re
            looking for the people who&apos;ll build alongside us.
          </p>
          <div className="flex flex-wrap gap-3 mb-12">
            <Link
              href="/join/apply"
              className="inline-flex items-center px-8 py-5 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors"
            >
              Start your application →
            </Link>
            <Link
              href="/portal"
              className="inline-flex items-center px-7 py-5 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
            >
              Resume an application
            </Link>
          </div>
          <div
            className="grid grid-cols-2 md:grid-cols-4 gap-6 pt-6 border-t border-[var(--brand-ink)]/20 text-xs font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--brand-gray)" }}
          >
            <div>
              <div className="text-3xl font-normal normal-case tracking-tight mb-1" style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}>~10 min</div>
              Application time
            </div>
            <div>
              <div className="text-3xl font-normal normal-case tracking-tight mb-1" style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}>6 steps</div>
              Auto-saved
            </div>
            <div>
              <div className="text-3xl font-normal normal-case tracking-tight mb-1" style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}>Resume</div>
              Anytime
            </div>
            <div>
              <div className="text-3xl font-normal normal-case tracking-tight mb-1" style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}>Free</div>
              Always
            </div>
          </div>
        </div>
      </section>

      {/* WAYS TO GET INVOLVED */}
      <section className="border-b-[3px] border-[var(--brand-ink)] px-6 py-24 md:py-32">
        <div className="max-w-5xl mx-auto">
          <div className="flex items-center gap-4 mb-6">
            <span className="w-12 h-[2px] bg-[var(--brand-rust)]" />
            <span className="text-xs font-bold uppercase tracking-[0.24em]" style={{ color: "var(--brand-rust)" }}>
              Four ways to join
            </span>
          </div>
          <h2
            className="text-[clamp(40px,6vw,84px)] leading-none tracking-[-0.025em] mb-16 max-w-3xl"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            Different paths in.<br />
            <span className="italic" style={{ color: "var(--brand-rust)" }}>Same mission.</span>
          </h2>
          <div className="grid md:grid-cols-2 gap-0 border-2 border-[var(--brand-ink)]">
            {[
              { title: "Apply for a role", body: "Engineering, design, content, ops, research, community, partnerships — full-time and intern positions across the team." },
              { title: "Become a contributor", body: "Project-based work for those who want to ship something specific without joining full-time." },
              { title: "Join the beta", body: "Test the move-in record and everything we ship after. Bug reports, feedback, suggestions." },
              { title: "Be a community member", body: "Share your renting stories, vote on features, attend events. The lightest commitment, still hugely valuable." },
            ].map((card, i) => (
              <div
                key={card.title}
                className={`p-8 md:p-10 ${i % 2 === 0 ? "md:border-r-2 border-[var(--brand-ink)]" : ""} ${i < 2 ? "border-b-2 border-[var(--brand-ink)]" : ""}`}
              >
                <div className="font-[family-name:var(--font-dm-serif)] text-3xl leading-tight mb-3" style={{ color: "var(--brand-ink)" }}>
                  {card.title}
                </div>
                <p className="text-base leading-relaxed" style={{ color: "var(--brand-gray)" }}>
                  {card.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* TRUTH LAYER */}
      <section className="bg-[var(--brand-ink)] text-[var(--brand-cream)] px-6 py-24 md:py-32">
        <div className="max-w-5xl mx-auto">
          <div className="flex items-center gap-4 mb-6">
            <span className="w-12 h-[2px] bg-[var(--brand-ochre)]" />
            <span className="text-xs font-bold uppercase tracking-[0.24em]" style={{ color: "var(--brand-ochre)" }}>
              Why this exists
            </span>
          </div>
          <p
            className="text-[clamp(28px,4.5vw,64px)] leading-[1.1] tracking-[-0.025em] max-w-4xl"
            style={{ fontFamily: "var(--font-dm-serif)" }}
          >
            Renting should feel like staying somewhere{" "}
            <span className="italic" style={{ color: "var(--brand-ochre)" }}>considered</span> — not <span className="italic" style={{ color: "var(--brand-ochre)" }}>fighting</span> for what&apos;s already yours. Accqui is the Truth Layer for Renting, and TalentOS is the operating system for everyone helping us build it.
          </p>
        </div>
      </section>

      {/* CTA */}
      <section className="px-6 py-24 md:py-32">
        <div className="max-w-3xl mx-auto text-center">
          <h2
            className="text-[clamp(40px,6vw,80px)] leading-none tracking-[-0.025em] mb-8"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            Ready?
          </h2>
          <Link
            href="/join/apply"
            className="inline-flex items-center px-10 py-5 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors"
          >
            Start your application →
          </Link>
          <p className="mt-8 text-xs font-semibold uppercase tracking-[0.18em]" style={{ color: "var(--brand-gray)" }}>
            ~10 minutes · auto-saved · resume anytime
          </p>
        </div>
      </section>
    </main>
  );
}
