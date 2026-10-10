import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL, legalLine } from "@/lib/legal";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";
import { redirect } from "next/navigation";
import { productSurface } from "@/lib/product-surface";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
import { PlannedCreditModelNotice } from "@/components/legal/PlannedCreditModelNotice";
import { publicProductHref } from "@/lib/public-navigation";

// Terms copy changes only by hand (see LEGAL.documentsUpdated) — daily ISR
// keeps the page warm without implying daily review.
export const revalidate = 86400;

export const metadata: Metadata = buildMetadata({
  title: "Terms of use",
  description:
    "The terms for using Accqui: the site, the application process, the community, and the tools we publish along the way.",
  path: "/terms",
});

export default function TermsPage() {
  // Published canonical links must resolve to the exact Rewards document that
  // was reviewed. Careers and the main site's existing copy remain untouched.
  if (productSurface() === "rewards" && !REWARDS_POLICIES_REQUIRE_REVIEW) redirect("/legal/terms");
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav {...(productSurface() === "rewards" ? { signInLabel: "App availability", signInHref: publicProductHref("rewards", "/rent-rewards#get-the-app") } : {})} />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">
              Terms of use · Version 1.0 · last updated {LEGAL.documentsUpdated}
            </p>
            <h1 className="play-prose__h1">The deal, in plain English.</h1>
          </header>

          <p>
            These terms cover your use of accqui.com and everything on it:
            the site, Accqui Rewards, the application process, the community,
            the beta programme, and the tools and templates we publish. By using the
            site you agree to them. If anything here is unclear, write to{" "}
            <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>{" "}
            and a human will explain it.
          </p>

          <PlannedCreditModelNotice />
          <h2>Earlier Accqui Rewards points and voucher releases</h2>
          <p>The following points clauses describe earlier releases and existing applicable terms. They do not describe earning under the planned pound-credit model or approve any retrospective transition.</p>
          <p>
            Consumer membership is free. Accqui Points are promotional units,
            not money, electronic money, savings or a bank balance. They cannot
            be withdrawn as cash, transferred to another person or used outside
            the rewards shown in Accqui. A reference value shown in the app is
            illustrative; each reward&apos;s exact points cost, benefit, expiry and
            restrictions are shown before you confirm.
          </p>
          <p>
            Points are earned only for eligible activity that our systems and
            participating business validate. They may remain pending while we
            complete checks. We may withhold or reverse points created by a
            duplicate, refund, error, abuse or invalid visit, using an auditable
            correction rather than silently changing history. A partner cannot
            directly alter your points balance.
          </p>
          <p>
            Local rewards are subject to availability, location, campaign
            limits and the terms shown in the app. Reserving a reward can hold
            the stated points until its short expiry. Successful one-use
            validation completes the redemption; an unused expired reservation
            releases the held points. Closing your account ends access to unused
            points, subject to any consumer rights that cannot lawfully be excluded.
          </p>

          <h2>Who we are</h2>
          <p>
            &quot;Accqui&quot;, &quot;we&quot; and &quot;us&quot; means{" "}
            {LEGAL.legalName}
            {LEGAL.companyNumber
              ? `, registered in ${LEGAL.registeredIn} under company number ${LEGAL.companyNumber}`
              : ""}
            {LEGAL.registeredOffice
              ? `, registered office ${LEGAL.registeredOffice}`
              : ", based in Leeds, UK"}
            . We are building tenant-protection tools, launching across the UK in
            2026.
          </p>

          <h2>What Accqui is right now</h2>
          <p>
            Accqui Rewards is being released in phases and is available only
            in participating launch areas and to the members we have admitted
            to that release. The wider tenant-protection platform remains
            pre-launch: visitors can join the waitlist, apply to help build
            Accqui, take part in approved beta programmes, and use the demos
            and letter templates we publish. Where the site shows a preview of
            a future tool, we label it. Previews don&apos;t create records, send
            letters, or store evidence. If we ever say something works before
            it does, tell us and we&apos;ll fix the words.
          </p>

          <h2>Your account</h2>
          <p>
            Creating an Accqui Rewards account or applying to help build Accqui
            requires a verified email. You&apos;re responsible for keeping your
            password private. You can ask us to delete an account whenever you
            like: Rewards members can do this in the app or through the{" "}
            <Link href="/account-deletion">account-deletion page</Link>;
            website members can use their{" "}
            <Link href={publicProductHref("careers", "/portal/data")}>Careers data rights page</Link>. See also our{" "}
            <Link href="/privacy">privacy notice</Link>.
          </p>

          <h2>Applications</h2>
          <p>
            When you apply, you promise the things you tell us are true. We
            promise to treat your application fairly and to keep it
            to the people who review it. We use AI tools to help us
            organise and summarise applications; people, not software,
            make every decision about them. Submitting an application
            doesn&apos;t create an employment relationship or any obligation
            on either side beyond what&apos;s written here.
          </p>

          <h2>Your content</h2>
          <p>
            Things you post to the community, the feedback board, or the bug
            tracker stay yours. By posting, you give us a non-exclusive
            licence to display them on the site and use them to improve
            Accqui. Don&apos;t post anything unlawful, hateful, deliberately
            misleading, or that isn&apos;t yours to share. We may remove
            content that breaks this rule and, in serious cases, close
            accounts.
          </p>

          <h2>Renting stories and research</h2>
          <p>
            If you share your renting experiences with us, we use them only
            with the consent you gave when you shared them, as set out in the{" "}
            <Link href="/privacy">privacy notice</Link>. Published insights
            are aggregated and anonymised.
          </p>

          <h2>Letters, templates and demos are not legal advice</h2>
          <p>
            Accqui is a drafting tool, not a law firm. Templates, letters,
            demos and any guidance on this site are general information to
            help you communicate clearly. They are not legal advice, and
            using them doesn&apos;t create any adviser relationship. For
            advice on your specific situation, speak to a solicitor, Shelter,
            Citizens Advice, or your local council.
          </p>

          <h2>What you may not do</h2>
          <ul>
            <li>Break the law, or try to break the site.</li>
            <li>Probe, scrape, overload, or attack the service, or attempt to access data that isn&apos;t yours.</li>
            <li>Misrepresent who you are in an application or impersonate anyone else.</li>
            <li>Use the site to harass anyone, including landlords and agents. Receipts, not revenge.</li>
          </ul>

          <h2>Our liability</h2>
          <p>
            The site is provided as-is while we build. We&apos;re responsible
            for foreseeable loss caused by us breaking these terms, and not
            for losses that aren&apos;t, including the outcome of decisions
            you make in a tenancy dispute after using the demos or templates.
            Nothing in these terms limits liability that cannot lawfully be
            limited (for example, for fraud, or for death or personal injury
            caused by negligence). Nothing here affects your statutory
            rights.
          </p>

          <h2>Changes</h2>
          <p>
            When we change these terms we&apos;ll update the version number
            and date at the top; for meaningful changes we&apos;ll post a
            notice on the site and, where we can, email account holders. If
            you don&apos;t accept a change, stop using the site, and you can
            ask us to delete your account at any time.
          </p>

          <h2>The boring-but-important bit</h2>
          <p>
            These terms are governed by the law of England and Wales, and the
            courts of England and Wales have non-exclusive jurisdiction. If
            you live in Scotland or Northern Ireland, you can also bring
            proceedings there. If one part of these terms turns out to be
            unenforceable, the rest still stands.
          </p>

          <footer className="play-prose__meta">
            {legalLine()}
            {" · "}
            <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>
            {" · "}
            <Link href="/privacy">Privacy notice</Link>
          </footer>
        </article>
      </main>
    </div>
  );
}
