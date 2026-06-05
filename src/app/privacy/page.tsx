import type { Metadata } from "next";
import { RETENTION_POLICY } from "@/lib/constants/uploads";

export const metadata: Metadata = {
  title: "Privacy notice",
};

export default function PrivacyPage() {
  return (
    <main className="flex-1 px-6 py-16 md:py-24 max-w-3xl mx-auto">
      <p
        className="text-xs font-bold uppercase tracking-[0.22em] mb-6"
        style={{ color: "var(--brand-rust)" }}
      >
        Privacy notice · last updated {new Date().toLocaleDateString("en-GB", { year: "numeric", month: "long" })}
      </p>
      <h1
        className="text-5xl md:text-6xl leading-[0.95] tracking-tight mb-12"
        style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
      >
        How we handle your data.
      </h1>

      <div className="prose max-w-none space-y-8 text-base leading-relaxed" style={{ color: "var(--brand-ink)" }}>
        <Section title="Who we are">
          <p>
            Accqui Ltd (the &quot;controller&quot;) is a UK rental-technology company
            building tools for tenants. TalentOS is our internal platform for
            applicants, contributors, beta testers, and community members.
            Contact: <a href="mailto:hello@accqui.com" className="underline">hello@accqui.com</a>.
          </p>
        </Section>

        <Section title="What we collect">
          <ul className="list-disc pl-6 space-y-2">
            <li>Your name, email, phone (optional), city, university, and the roles you&apos;re interested in.</li>
            <li>Optional links: LinkedIn, portfolio, GitHub, X.</li>
            <li>Your answers to our application questions and renting-research questions.</li>
            <li>Optional uploads: CV, portfolio, audio, video.</li>
            <li>Basic analytics: session, page views, anonymised event counts.</li>
          </ul>
        </Section>

        <Section title="Why we collect it">
          <ul className="list-disc pl-6 space-y-2">
            <li><strong>Recruitment</strong> — to evaluate your application and (if relevant) invite you to interview.</li>
            <li><strong>Research</strong> — to understand how renting works for real people, with your explicit consent.</li>
            <li><strong>Community & beta testing</strong> — only if you opt in.</li>
          </ul>
          <p>
            Legal basis: legitimate interest (recruitment) and your consent
            (research, community, beta). You can withdraw consent at any time.
          </p>
        </Section>

        <Section title="How long we keep it">
          <ul className="list-disc pl-6 space-y-2">
            <li><strong>Rejected applicants</strong>: {RETENTION_POLICY.rejected_months} months.</li>
            <li><strong>Waitlisted applicants</strong>: {RETENTION_POLICY.waitlisted_months} months.</li>
            <li><strong>Accepted contributors</strong>: until you delete your account.</li>
            <li><strong>Research data</strong>: anonymised after {RETENTION_POLICY.research_anonymise_months} months.</li>
            <li><strong>Audit logs</strong>: {RETENTION_POLICY.audit_logs_years} years (legal requirement).</li>
          </ul>
        </Section>

        <Section title="Your rights">
          <p>You can at any time:</p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Download all data we hold about you.</li>
            <li>Delete your account and the data associated with it.</li>
            <li>Correct anything that&apos;s wrong.</li>
            <li>Withdraw consent for research, community, or beta.</li>
          </ul>
          <p>
            Email <a href="mailto:hello@accqui.com" className="underline">hello@accqui.com</a> from the address
            on your application and we&apos;ll action within 30 days.
          </p>
        </Section>

        <Section title="Who we share it with">
          <p>
            We do not sell your data. We share it only with the third-party
            tools that make the platform work:
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Supabase (database + storage, EU region)</li>
            <li>Vercel (hosting, EU region)</li>
            <li>Resend (transactional email)</li>
            <li>Cal.com (interview scheduling)</li>
            <li>Anthropic (AI review — only application content, not contact details)</li>
          </ul>
        </Section>

        <Section title="Cookies">
          <p>
            We use one essential cookie to keep you signed in and (with your
            consent) one analytics cookie to count anonymised page views.
            No third-party trackers, no marketing pixels.
          </p>
        </Section>

        <Section title="Complaints">
          <p>
            If you&apos;re unhappy with how we handle your data, you can complain to
            the UK Information Commissioner&apos;s Office:{" "}
            <a href="https://ico.org.uk/" className="underline">ico.org.uk</a>.
          </p>
        </Section>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2
        className="text-3xl mb-4"
        style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
      >
        {title}
      </h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
