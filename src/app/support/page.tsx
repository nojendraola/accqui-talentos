import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import { LEGAL, legalLine } from "@/lib/legal";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 86400;

export const metadata: Metadata = buildMetadata({
  title: "Accqui support",
  description: "Get help with Accqui app information, membership, rewards, existing vouchers or privacy.",
  path: "/support",
});

export default function SupportPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav hideSignIn />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">Accqui support</p>
            <h1 className="play-prose__h1">How can we help?</h1>
          </header>

          <p>
            Email <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a> from
            the address on your Accqui account. We aim to acknowledge support
            requests within two UK business days. Please do not email passwords,
            payment details or one-use voucher codes.
          </p>

          <h2>Include in your message</h2>
          <ul>
            <li>A short description of what happened and when.</li>
            <li>The business or reward name, if the issue concerns a visit or voucher.</li>
            <li>Any reference shown in the app, but never your password.</li>
            <li>Your device type and app version for a technical problem.</li>
          </ul>

          <h2>Planned app credit and membership</h2>
          <p>
            The pound-credit model is pending launch. See our <Link href="/rent-rewards#get-the-app">app information and download availability</Link> and <Link href="/legal/terms">planned credit terms</Link> for details.
            Customer registration, rent proof, membership, balances and purchases
            belong in the app. This update does not convert earlier points or
            change an issued voucher’s conditions.
          </p>

          <h2>Earlier points and visits</h2>
          <p>
            Pending points are not yet available to redeem. If a verified visit
            or return-journey milestone appears wrong, send the business name,
            date and in-app reference so we can review the audit trail. Partners
            cannot change your balance directly.
          </p>

          <h2>Existing vouchers</h2>
          <p>
            Check the reward&apos;s expiry and restrictions before revealing it. A
            voucher is one-use and may be valid only at the location shown. If a
            reservation expires unused, its reserved points should be released.
            Contact us if your wallet does not update.
          </p>

          <h2>Privacy and account deletion</h2>
          <p>
            Read our <Link href="/privacy">privacy notice</Link> or follow the
            public <Link href="/account-deletion">account deletion instructions</Link>.
            You can also delete an accessible account inside the app under
            <strong> You → Privacy and account</strong>.
          </p>

          <footer className="play-prose__meta">
            {legalLine()}
            {" · "}
            <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>
          </footer>
        </article>
      </main>
    </div>
  );
}
