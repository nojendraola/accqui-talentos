import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL, legalLine } from "@/lib/legal";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";

// Prize-draw terms change only by hand (see LEGAL.documentsUpdated); daily
// ISR keeps the page warm without implying daily review. Every specific we
// don't yet know is left as a visible [bracketed placeholder] for the
// founder to fill before the draw opens; we never invent dates or numbers.
export const revalidate = 86400;

export const metadata: Metadata = buildMetadata({
  title: "Giveaway terms and conditions",
  description:
    "The rules for the Accqui prize draw: who can enter, how to enter, the prize, how the winner is picked, and how we use your data.",
  path: "/giveaway-terms",
});

export default function GiveawayTermsPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">
              Prize draw terms and conditions · last updated {LEGAL.documentsUpdated}
            </p>
            <h1 className="play-prose__h1">The giveaway rules, in plain English.</h1>
          </header>

          <p>
            These terms govern the Accqui renting-review prize draw (the
            &quot;draw&quot;). By entering, you accept these rules. Anything in
            square brackets is a detail we will confirm before the draw opens;
            if a bracketed detail is still showing when you read this, the draw
            has not been finalised yet.
          </p>

          <h2>1. The promoter</h2>
          <p>
            The promoter is {LEGAL.legalName}
            {LEGAL.companyNumber
              ? `, registered in ${LEGAL.registeredIn} under company number ${LEGAL.companyNumber}`
              : ""}
            {LEGAL.registeredOffice
              ? `, registered office ${LEGAL.registeredOffice}`
              : ", based in Leeds, UK"}
            {" "}(&quot;Accqui&quot;, &quot;we&quot;, &quot;us&quot;). Questions
            about the draw go to{" "}
            <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>.
            This draw is not sponsored, endorsed, or administered by, or
            associated with, any social network, ticket seller, venue, or artist.
          </p>

          <h2>2. Who can enter (eligibility)</h2>
          <ul>
            <li>You must be [18 or over? 16 or over?] at the date of entry.</li>
            <li>You must be [a UK resident? resident in England and Wales?].</li>
            <li>[Open to everyone? Open to current students only? If students only, state which institutions or how student status is confirmed.]</li>
            <li>Employees of Accqui, their immediate families, and anyone professionally connected with the draw may not enter.</li>
            <li>One entry per person. Duplicate, automated, or bulk entries will be disqualified.</li>
          </ul>

          <h2>3. How to enter</h2>
          <p>
            To enter, complete a renting review and join the Accqui waitlist in
            the same submission: share your renting story, answer the review
            questions, and give a valid email address so we can contact you if
            you win. Submitting a valid review with your email is your entry, and
            it adds you to our waitlist. No purchase is necessary and there is no
            entry fee. Entries that are incomplete, that we cannot verify, or that
            contain content breaching our{" "}
            <Link href="/terms">terms of use</Link> will not be counted.
          </p>

          <h2>4. Entry period</h2>
          <p>
            The draw opens at [open date and time, including time zone] and
            closes at [closing date and time, including time zone]. Entries
            received after the closing time will not be counted, however they
            arrive. We may extend, shorten, or reopen the entry period; if we do,
            we will update this page.
          </p>

          <h2>5. The prize</h2>
          <p>
            The prize is [X] ticket(s) to see Diljit Dosanjh live at [venue],
            [city] on [concert date]. [State whether travel, accommodation, and
            any other costs are included; if not, say they are the winner&apos;s
            responsibility.] There [is one prize / are X prizes] in total, and [X]
            winner(s) will be selected.
          </p>
          <p>
            The prize is as stated and cannot be sold or transferred by the winner
            unless we agree in writing. If the advertised prize becomes
            unavailable for reasons beyond our control (for example the event is
            cancelled or rescheduled), we may substitute a prize of equal or
            greater value.
          </p>

          <h2>6. No cash alternative</h2>
          <p>
            There is no cash alternative to the prize, in whole or in part, and
            the prize is non-exchangeable.
          </p>

          <h2>7. How the winner is chosen and told</h2>
          <p>
            The winner will be drawn at random from all valid entries by an
            independent person or a verifiably random process after [draw date].
            We will notify the winner by email, using the address given at entry,
            within [N] days of the draw. The winner must respond to claim the
            prize within [N] days of being contacted. If a winner cannot be
            reached, does not respond in time, or does not meet the eligibility
            rules, we may draw an alternative winner. We will make the winner&apos;s
            first name and county available on request, in line with prize-draw
            good practice, unless the winner objects.
          </p>

          <h2>8. How we use your data</h2>
          <p>
            When you enter, you join the Accqui waitlist. We use your email to
            run the draw, to contact you if you win, and to write to you about
            Accqui as described in our{" "}
            <Link href="/privacy">privacy notice</Link>. Your name and email are
            kept private and are never published. Your renting review is shown
            anonymously: we never attach your name to it. You can ask us to remove
            you from the waitlist, or to delete your data, at any time by emailing{" "}
            <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>. See
            the <Link href="/privacy">privacy notice</Link> for the full detail on
            what we hold and your rights.
          </p>

          <h2>9. Our decisions</h2>
          <p>
            The promoter&apos;s decision on all matters relating to the draw is
            final, and no correspondence will be entered into. We may disqualify
            any entry we reasonably believe breaches these terms or is made in bad
            faith. We may cancel or amend the draw, or these terms, where
            circumstances make this unavoidable; we will not do so to reduce the
            advertised prize without good reason, and we will post any change on
            this page.
          </p>

          <h2>10. Governing law</h2>
          <p>
            These terms and the draw are governed by the law of England and
            Wales, and the courts of England and Wales have jurisdiction. Nothing
            here affects your statutory rights.
          </p>

          <footer className="play-prose__meta">
            {legalLine()}
            {" · "}
            <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>
            {" · "}
            <Link href="/privacy">Privacy notice</Link>
            {" · "}
            <Link href="/terms">Terms of use</Link>
          </footer>
        </article>
      </main>
    </div>
  );
}
