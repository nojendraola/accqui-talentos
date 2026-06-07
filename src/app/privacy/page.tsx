import type { Metadata } from "next";
import { RETENTION_POLICY } from "@/lib/constants/uploads";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";

// Privacy copy rarely changes — revalidate once a day.
export const revalidate = 86400;

export const metadata: Metadata = buildMetadata({
  title: "Privacy notice",
  description:
    "How Accqui collects, uses, and protects your data. Your rights, our processors, and how to get in touch.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">
              Privacy notice · last updated{" "}
              {new Date().toLocaleDateString("en-GB", { year: "numeric", month: "long" })}
            </p>
            <h1 className="play-prose__h1">How we handle your data.</h1>
          </header>

          <h2>Who we are</h2>
          <p>
            Accqui Ltd (the &quot;controller&quot;) is a UK rental-technology company
            building tools for tenants. TalentOS is our internal platform for
            applicants, contributors, beta testers, and community members.
            Contact: <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>

          <h2>What we collect</h2>
          <ul>
            <li>Your name, email, phone (optional), city, university, and the roles you&apos;re interested in.</li>
            <li>Optional links: LinkedIn, portfolio, GitHub, X.</li>
            <li>Your answers to our application questions and renting-research questions.</li>
            <li>Optional uploads: CV, portfolio, audio, video.</li>
            <li>Basic analytics: session, page views, anonymised event counts.</li>
          </ul>

          <h2>Why we collect it</h2>
          <ul>
            <li><strong>Recruitment</strong> — to evaluate your application and (if relevant) invite you to interview.</li>
            <li><strong>Research</strong> — to understand how renting works for real people, with your explicit consent.</li>
            <li><strong>Community &amp; beta testing</strong> — only if you opt in.</li>
          </ul>
          <p>
            Legal basis: legitimate interest (recruitment) and your consent
            (research, community, beta). You can withdraw consent at any time.
          </p>

          <h2>How long we keep it</h2>
          <ul>
            <li><strong>Rejected applicants</strong>: {RETENTION_POLICY.rejected_months} months.</li>
            <li><strong>Waitlisted applicants</strong>: {RETENTION_POLICY.waitlisted_months} months.</li>
            <li><strong>Accepted contributors</strong>: until you delete your account.</li>
            <li><strong>Research data</strong>: anonymised after {RETENTION_POLICY.research_anonymise_months} months.</li>
            <li><strong>Audit logs</strong>: {RETENTION_POLICY.audit_logs_years} years (legal requirement).</li>
          </ul>

          <h2>Your rights</h2>
          <p>You can at any time:</p>
          <ul>
            <li>Download all data we hold about you.</li>
            <li>Delete your account and the data associated with it.</li>
            <li>Correct anything that&apos;s wrong.</li>
            <li>Withdraw consent for research, community, or beta.</li>
          </ul>
          <p>
            Email <a href="mailto:hello@accqui.com">hello@accqui.com</a> from the address
            on your application and we&apos;ll action within 30 days.
          </p>

          <h2>Voice answers</h2>
          <p>
            Some browsers let you speak your application answers rather than
            type them. If you use this feature, your audio is sent to your
            browser&apos;s built-in speech service (provided by your browser
            or operating system) to convert it to text — we do not send the
            audio to our servers, and we don&apos;t store it unless you
            separately tell us you&apos;re happy for us to.
          </p>
          <p>
            The final text you save is what we hold, not the audio. You can
            always edit the transcript before saving, or just type instead —
            voice is entirely optional.
          </p>

          <h2>Interview recordings and transcripts</h2>
          <p>
            We only record or transcribe your interview if you give explicit
            permission on your booking page. If you do consent:
          </p>
          <ul>
            <li>
              <strong>Recording</strong> — a copy of the call is stored
              securely so the team can revisit it while making a decision.
            </li>
            <li>
              <strong>Transcript</strong> — we may convert the recording to
              text. The transcript is used internally to help the team review
              your interview fairly, with consistent notes for every candidate.
            </li>
            <li>
              <strong>Feedback</strong> — if you&apos;re not selected and
              you&apos;ve also consented to feedback processing, we may use
              your transcript and interviewer notes to write you a thoughtful,
              personalised piece of feedback. A super-admin reviews and approves
              this before it is ever sent to you.
            </li>
          </ul>
          <p>
            You can change any of these preferences at any time by emailing{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>

          <h2>Who we share it with</h2>
          <p>
            We do not sell your data. We share it only with the third-party
            tools that make the platform work:
          </p>
          <ul>
            <li>Supabase (database + storage, EU region)</li>
            <li>Vercel (hosting, EU region)</li>
            <li>Resend (transactional email)</li>
            <li>Cal.com (interview scheduling)</li>
            <li>Anthropic (AI review — only application content, not contact details)</li>
            <li>
              Notion (interview meeting notes and, where you have consented,
              interview transcripts — used internally by the hiring team only)
            </li>
          </ul>

          <h2>Cookies</h2>
          <p>
            We use one essential cookie to keep you signed in and (with your
            consent) one analytics cookie to count anonymised page views.
            No third-party trackers, no marketing pixels.
          </p>

          <h2>Complaints</h2>
          <p>
            If you&apos;re unhappy with how we handle your data, you can complain to
            the UK Information Commissioner&apos;s Office:{" "}
            <a href="https://ico.org.uk/">ico.org.uk</a>.
          </p>

          <footer className="play-prose__meta">
            Contact: <a href="mailto:hello@accqui.com">hello@accqui.com</a>
            {" · "}
            <a href="https://ico.org.uk/">ICO complaints</a>
            {" · "}
            Last updated{" "}
            {new Date().toLocaleDateString("en-GB", { year: "numeric", month: "long" })}
          </footer>
        </article>
      </main>
    </div>
  );
}
