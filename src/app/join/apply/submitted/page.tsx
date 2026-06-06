// Confirmation page shown after a successful submit.
// Pure Server Component — no data fetching. The wizard pushes here once
// submitApplication() resolves ok.
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "You're in",
  description: "Your application has been received.",
};

export default function SubmittedPage() {
  return (
    <main className="flex-1 flex items-center justify-center px-6 py-24 md:py-32">
      <div className="max-w-2xl mx-auto text-center">
        <div
          className="inline-block text-xs font-bold uppercase tracking-[0.22em] bg-[var(--brand-rust)] text-[var(--brand-cream)] px-4 py-2 mb-10"
        >
          Application received
        </div>

        <h1
          className="text-[clamp(56px,10vw,120px)] leading-[0.9] tracking-[-0.025em] mb-8"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          You&apos;re{" "}
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            in.
          </span>
        </h1>

        <p
          className="text-xl md:text-2xl font-medium leading-snug mb-6"
          style={{ color: "var(--brand-ink)" }}
        >
          Thank you. Your application has landed safely with us.
        </p>

        <p
          className="text-lg leading-relaxed mb-4"
          style={{ color: "var(--brand-gray)" }}
        >
          We read every single application ourselves — properly, not a keyword
          scan — so it takes us a little time to do yours justice. If your story
          resonates, we&apos;ll be in touch to talk. Keep an eye on your inbox
          (a confirmation is on its way there too).
        </p>

        <p
          className="text-lg leading-relaxed mb-12"
          style={{ color: "var(--brand-gray)" }}
        >
          There&apos;s nothing more you need to do for now. You can come back any
          time to check where things stand.
        </p>

        <div className="flex flex-wrap gap-3 justify-center">
          <Link
            href="/portal"
            className="inline-flex items-center px-8 py-5 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors"
          >
            Track your application →
          </Link>
          <Link
            href="/"
            className="inline-flex items-center px-7 py-5 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
          >
            Back to home
          </Link>
        </div>

        <p
          className="mt-12 text-xs font-semibold uppercase tracking-[0.18em]"
          style={{ color: "var(--brand-gray)" }}
        >
          Thank you for helping us fix renting in Britain
        </p>
      </div>
    </main>
  );
}
