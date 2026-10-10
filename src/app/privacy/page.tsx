import { PlannedCreditModelNotice } from "@/components/legal/PlannedCreditModelNotice";
import { publicProductHref } from "@/lib/public-navigation";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { productSurface } from "@/lib/product-surface";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
import { RETENTION_POLICY } from "@/lib/constants/uploads";
import { DESK_RETENTION_MONTHS } from "@/lib/offers-desk/catalogue";
import { LEGAL, legalLine } from "@/lib/legal";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";

// Privacy copy rarely changes — revalidate once a day. The "last updated"
// date comes from LEGAL.documentsUpdated and changes only when the words
// change; never stamp it with new Date() (it destroys the consent trail).
export const revalidate = 86400;

export const metadata: Metadata = buildMetadata({
  title: "Privacy notice",
  description:
    "How Accqui collects, uses, and protects your data. Your rights, our processors, and how to get in touch.",
  path: "/privacy",
});

export default function PrivacyPage() {
  if (productSurface() === "rewards" && !REWARDS_POLICIES_REQUIRE_REVIEW) redirect("/legal/privacy");
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav {...(productSurface() === "rewards" ? { signInLabel: "App availability", signInHref: publicProductHref("rewards", "/rent-rewards#get-the-app") } : {})} />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">
              Privacy notice · last updated {LEGAL.privacyUpdated}
            </p>
            <h1 className="play-prose__h1">How we handle your data.</h1>
          </header>

          <h2>Who we are</h2>
          <p>
            {LEGAL.legalName} (the &quot;controller&quot;) is a UK rental-technology
            company building tools for tenants
            {LEGAL.companyNumber
              ? `, registered in ${LEGAL.registeredIn} under company number ${LEGAL.companyNumber}`
              : ""}
            {LEGAL.icoRegistration
              ? `, ICO registration ${LEGAL.icoRegistration}`
              : ""}
            . This notice covers our applicant, contributor, beta, community,
            waitlist, Move-In and Accqui Rewards services. Contact:{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>

          <PlannedCreditModelNotice kind="privacy" />
          <h2>Earlier Accqui Rewards app releases</h2>
          <p>The description below records earlier release behaviour. It does not establish the permissions, processing or retention of the planned app credit model, which require review before launch.</p>
          <p>
            If you use Accqui Rewards, we process your name, email, internal
            member identifier, saved places, return-visit journeys, points
            ledger, voucher reservations and redemption history. We also keep
            the minimum pseudonymous evidence needed to validate a partner
            visit, prevent duplicate claims, reconcile campaign budgets and
            investigate fraud or support requests.
          </p>
          <p>
            Version 1.0 does not request your device location, contacts,
            photos, camera, advertising identifier or bank data. Distances in
            the app are calculated from a public launch-area centre. We do not
            sell Rewards data or give participating businesses your name or
            email. A business sees only records for its own venue and
            campaign: a partner-scoped pseudonymous reference, the points
            awarded, voucher or check-in status, and the minimum timestamps
            needed to operate, support and reconcile that reward.
          </p>
          <p>
            Firebase Authentication and our Google Cloud hosting automatically
            process technical request and security information such as your IP
            address, user-agent, request time, requested service path, response
            status and latency. We use this only to sign you in, protect the
            service, investigate abuse and keep it reliable—not for advertising
            or cross-app tracking. The production log and backup retention
            schedule will be recorded here before the public Rewards launch.
          </p>

          <h2>What we collect</h2>
          <ul>
            <li>Your name, email, phone (optional), city, university, and the roles you&apos;re interested in.</li>
            <li>Optional links: LinkedIn, portfolio, GitHub, X.</li>
            <li>Your answers to our application questions and renting-research questions.</li>
            <li>Optional uploads: CV, portfolio, audio, video.</li>
            <li>If you join the waitlist: your email, plus your browser type and the page that referred you (so we know which cities and channels to prioritise), and, if you tell us, your city.</li>
            <li>If you share a renting story: the story itself and your answers to the optional follow-up questions, plus the page that referred you; your town or city and an email address only if you choose to give them. Stories are anonymous by default: no account, no name.</li>
            <li>If you take part in the community or beta programme: your posts, comments, bug reports, and feedback.</li>
            <li>If you create a Move-In Record (London beta): the property address and move-in date you enter, your room notes, and the photos you upload: photographs of the inside of your home, which we treat accordingly (see below).</li>
          </ul>
          <p>
            Where our application forms save your progress as you go, authorised
            Accqui administrators may view your saved draft responses before
            final submission, for operational and support purposes. You can ask
            us to delete an unsubmitted draft at any time.
          </p>
          <p>
            If you start an application and return later, we may use your saved
            answers to let you continue from where you left off.
          </p>
          <p>
            If you start but do not finish an application, we may contact you
            with a reminder and a link to continue your saved application.
          </p>

          <h2>Your Move-In Record</h2>
          <p>
            Your record belongs to you. Its contents, the photos, notes,
            address and dates, are readable only by your account: our staff
            can count how many records and photos exist, but cannot read or
            view them. If you ask us for help with your record, the access we
            make to assist you is logged, and we&apos;ll tell you about it.
            Each photo is timestamped at the moment it reaches our servers,
            and nothing in a record can be edited afterwards except your own
            notes. You can export your record as a PDF or delete it whenever
            you like. Deleting removes the photos and the data immediately,
            and we keep it until you do.
          </p>
          <p>
            We currently run <strong>no analytics</strong>: no page-view
            tracking, no event counters, no marketing pixels. If that
            changes, we&apos;ll update this notice and ask for your consent
            first.
          </p>

          <h2>Why we collect it</h2>
          <ul>
            <li><strong>Recruitment</strong>: to evaluate your application and (if relevant) invite you to interview.</li>
            <li><strong>Research</strong>: to understand how renting works for real people. When you submit an application (agreeing to this notice and our terms) you consent to us using your answers, anonymised, for this research. You can withdraw at any time.</li>
            <li><strong>Community &amp; beta testing</strong>: we may invite applicants to take part in our community and beta programme. You can opt out at any time.</li>
            <li><strong>Waitlist</strong>: with your consent, to write to you when Accqui opens in your city; kept until launch in your city or until you ask us to remove you.</li>
          </ul>
          <p>
            Legal basis: legitimate interest (recruitment) and your consent,
            given when you submit your application and accept this notice and our
            terms, for research, community, and beta. You can withdraw that
            consent at any time by emailing{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>

          <h2>How long we keep it</h2>
          <ul>
            <li><strong>Rejected applicants</strong>: {RETENTION_POLICY.rejected_months} months.</li>
            <li><strong>Waitlisted applicants</strong>: {RETENTION_POLICY.waitlisted_months} months.</li>
            <li><strong>Accepted contributors</strong>: until you delete your account.</li>
            <li><strong>Research data</strong>: anonymised after {RETENTION_POLICY.research_anonymise_months} months.</li>
            <li><strong>Audit logs</strong>: up to {RETENTION_POLICY.audit_logs_years} years. This is our chosen limit so security incidents and disputes about decisions can be investigated long after the fact.</li>
            <li><strong>Rewards account preferences</strong>: while your account is active, then deleted or anonymised after account closure.</li>
            <li><strong>Details you give at an Accqui stand for a partner-offer voucher</strong>: {DESK_RETENTION_MONTHS} months from the day you gave them, unless you asked to hear about Rent Rewards, in which case until you ask us to stop.</li>
            <li><strong>Rewards ledger, voucher and validation records</strong>: only for the approved reconciliation, fraud-prevention, dispute and legal retention period, then deleted or anonymised. We will confirm that schedule before the public Rewards launch and update this notice if the period changes.</li>
          </ul>

          <h2>International transfers</h2>
          <p>
            Some service providers may process information outside the UK. Where
            that happens, we use the provider&apos;s data-processing agreement and
            an approved transfer safeguard, such as the UK International Data
            Transfer Agreement or the UK Addendum to the EU standard contractual
            clauses, unless an adequacy regulation applies.
          </p>

          <h2>Your rights</h2>
          <p>You can at any time:</p>
          <ul>
            <li>Download the data we hold about you: your application data instantly from your portal; anything beyond it, email us and we&apos;ll compile it.</li>
            <li>Delete your account and the data associated with it.</li>
            <li>Correct anything that&apos;s wrong.</li>
            <li>Withdraw consent for research, community, or beta.</li>
            <li>Object to, or ask us to restrict, processing based on our legitimate interests, including the recruitment processing described above.</li>
            <li>Receive the data you gave us in a portable, machine-readable format.</li>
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
            or operating system) to convert it to text. We do not send the
            audio to our servers, and we don&apos;t store it unless you
            separately tell us you&apos;re happy for us to.
          </p>
          <p>
            The final text you save is what we hold, not the audio. You can
            always edit the transcript before saving, or just type instead.
            Voice is entirely optional.
          </p>

          <h2>Interview recordings and transcripts</h2>
          <p>
            We only record or transcribe your interview if you give explicit
            permission on your booking page. If you do consent:
          </p>
          <ul>
            <li>
              <strong>Recording</strong>: a copy of the call is stored
              securely so the people who review your application can revisit
              it while making a decision.
            </li>
            <li>
              <strong>Transcript</strong>: we may convert the recording to
              text. The transcript is used internally to help the people who
              review your application assess your interview fairly, with
              consistent notes for every candidate.
            </li>
            <li>
              <strong>Feedback</strong>: if you&apos;re not selected and
              you&apos;ve also consented to feedback processing, we may use
              your transcript and interviewer notes to write you a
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
            <li>Google Cloud (Rewards API, database hosting, security logging and operational processing)</li>
            <li>Google Firebase / Identity Platform (Rewards account sign-in and identity)</li>
            <li>Netlify (website hosting)</li>
            <li>Resend (transactional email)</li>
            <li>Cal.com (interview scheduling)</li>
            <li>
              Anthropic (AI assistance with application review, interview
              summaries and, with your consent, feedback drafting; they
              receive your application answers and your name, plus interview
              transcripts and notes where you&apos;ve consented, never your
              email or phone number from our records; processed in the United
              States under Anthropic&apos;s data-processing agreement)
            </li>
            <li>
              Notion (interview meeting notes and, where you have consented,
              interview transcripts, used internally by the people who review
              your application only)
            </li>
          </ul>

          <h2>How we use AI</h2>
          <p>
            We use AI tools (Anthropic&apos;s Claude) to help us organise,
            summarise, and score applications against a written rubric, and,
            with your consent, to help draft interview feedback. Our tools
            may organise and summarise an application automatically when it
            arrives; a person makes every decision. AI never
            makes a decision about you: every shortlisting, interview, and
            offer decision is made by a person, and AI-drafted feedback is
            reviewed and approved by a senior reviewer before it is sent.
            If you&apos;d like a decision re-checked without any AI
            assistance, email us. A person will re-review your application
            without using AI tools, normally within 14 days.
          </p>

          <h2>Cookies</h2>
          <p>
            We use essential cookies only, to keep you signed in and your
            application secure. No analytics cookies run today. Acknowledging
            an essential-cookie notice is not consent to future analytics;
            optional cookies would need a separate choice before they run. No
            third-party trackers, no marketing pixels.
          </p>

          <h2>Complaints</h2>
          <p>
            If you&apos;re unhappy with how we handle your data, you can complain to
            the UK Information Commissioner&apos;s Office:{" "}
            <a href="https://ico.org.uk/">ico.org.uk</a>.
          </p>

          <footer className="play-prose__meta">
            {legalLine()}
            {" · "}
            <a href="https://ico.org.uk/">ICO complaints</a>
            {" · "}
            Last updated {LEGAL.privacyUpdated}
          </footer>
        </article>
      </main>
    </div>
  );
}
