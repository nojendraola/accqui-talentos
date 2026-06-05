import Link from "next/link";

export default function Home() {
  return (
    <main className="flex-1 flex items-center justify-center px-6 py-24">
      <div className="max-w-2xl">
        <div className="inline-block text-xs font-bold uppercase tracking-[0.22em] text-[var(--accent)] mb-8">
          Accqui TalentOS · v0.0.1
        </div>
        <h1
          className="font-[family-name:var(--font-dm-serif)] text-5xl md:text-7xl leading-[0.95] tracking-tight mb-8"
          style={{ color: "var(--fg)" }}
        >
          Renting in Britain is broken.
          <br />
          <span style={{ color: "var(--accent)" }} className="italic">
            We&apos;re fixing it.
          </span>
        </h1>
        <p
          className="text-lg md:text-xl leading-relaxed mb-10 max-w-xl"
          style={{ color: "var(--fg)" }}
        >
          Accqui TalentOS is the internal operating system for everyone
          building Accqui with us — applicants, contributors, beta testers,
          and the community.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/join"
            className="inline-flex items-center px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--accent)] transition-colors"
          >
            Apply to join →
          </Link>
          <Link
            href="/portal"
            className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
          >
            My application
          </Link>
        </div>
        <p
          className="mt-12 text-xs font-bold uppercase tracking-[0.22em]"
          style={{ color: "var(--muted)" }}
        >
          ⏤  Phase 0 · scaffold only · UI coming soon
        </p>
      </div>
    </main>
  );
}
