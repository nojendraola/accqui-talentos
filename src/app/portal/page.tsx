import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Your application",
  description: "Sign in to view your application status, messages, and interview details.",
};

export default function PortalPage() {
  // TODO Phase 1C: replace with magic-link sign-in form, then a dashboard
  // showing status, messages, interviews, beta access.
  return (
    <main className="flex-1 px-6 py-24 md:py-32 max-w-2xl mx-auto">
      <div className="inline-block text-xs font-bold uppercase tracking-[0.22em] bg-[var(--brand-rust)] text-[var(--brand-cream)] px-4 py-2 mb-8">
        Coming next
      </div>
      <h1
        className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-8"
        style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
      >
        Your application,
        <br />
        <span className="italic" style={{ color: "var(--brand-rust)" }}>
          on the record.
        </span>
      </h1>
      <p className="text-lg leading-relaxed mb-12" style={{ color: "var(--brand-ink)" }}>
        The applicant portal is being built. You&apos;ll sign in here with a magic link
        to see your application status, messages from the team, interview booking,
        and beta-tester access.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/join/apply"
          className="inline-flex items-center px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors"
        >
          Start an application →
        </Link>
        <Link
          href="/join"
          className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
        >
          Back to /join
        </Link>
      </div>
    </main>
  );
}
