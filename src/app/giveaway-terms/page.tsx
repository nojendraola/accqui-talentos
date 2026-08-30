import type { Metadata } from "next";
import Link from "next/link";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";

// TEMPORARILY INACTIVE. The full prize-draw terms are being finalised, so this
// route serves a clean, noindexed "coming soon" placeholder rather than a draft
// full of bracketed blanks. The complete terms template (10 sections) lives in
// git history at commit 28569cc and is restored here once the founder confirms
// the specifics (dates, prize, eligibility, draw + notification timing).
export const revalidate = 3600;

export const metadata: Metadata = buildMetadata({
  title: "Giveaway terms and conditions",
  description:
    "The full terms for the Accqui giveaway will be published here before the draw opens.",
  path: "/giveaway-terms",
  noindex: true,
});

export default function GiveawayTermsPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">Giveaway terms and conditions</p>
            <h1 className="play-prose__h1">Coming soon.</h1>
          </header>
          <p>
            The full terms and conditions for the Diljit Dosanjh ticket giveaway
            are being finalised and will be published here before the draw opens.
            Thank you for your patience.
          </p>
          <p>
            Entering is simple: complete a renting review and join the waitlist,
            and you are in the draw. Any questions? Write to us at{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
          </p>
          <p>
            <Link href="/review">Back to the review</Link>
          </p>
        </article>
      </main>
    </div>
  );
}
