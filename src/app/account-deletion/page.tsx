import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import { LEGAL, legalLine } from "@/lib/legal";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 86400;

export const metadata: Metadata = buildMetadata({
  title: "Delete your Accqui account",
  description: "How to permanently close your Accqui account and request deletion of your personal data.",
  path: "/account-deletion",
});

export default function AccountDeletionPage() {
  const subject = encodeURIComponent("Delete my Accqui account");

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav hideSignIn />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">Account and data controls</p>
            <h1 className="play-prose__h1">Delete your Accqui account.</h1>
          </header>

          <h2>If you can open the app</h2>
          <ol>
            <li>Open <strong>You</strong>.</li>
            <li>Choose <strong>Privacy and account</strong>.</li>
            <li>Select <strong>Delete my account</strong>, read the explanation and confirm.</li>
          </ol>

          <h2>If you cannot access the app</h2>
          <p>
            Email <a href={`mailto:${LEGAL.contactEmail}?subject=${subject}`}>{LEGAL.contactEmail}</a> from
            the address registered to your account with the subject
            &quot;Delete my Accqui account&quot;. We may ask you to verify control of
            that email address before acting, but we will never ask for your password.
          </p>

          <h2>What happens</h2>
          <ul>
            <li>Your Accqui member access and sign-in identity are closed.</li>
            <li>Unused active voucher reservations are released.</li>
            <li>Saved places and return-journey preferences are deleted or anonymised.</li>
            <li>You will lose access to your points and reward history.</li>
          </ul>
          <p>
            Limited records may be retained where necessary for financial
            reconciliation, fraud prevention, security, disputes or legal duties.
            They are access-restricted and deleted or anonymised when the approved
            retention period ends. See the <Link href="/privacy">privacy notice</Link> for
            your rights and complaint route.
          </p>

          <h2>Timing and help</h2>
          <p>
            We aim to acknowledge emailed requests within two UK business days
            and complete verified requests without undue delay, normally within
            30 days. If you need help first, visit <Link href="/support">Accqui support</Link>.
          </p>

          <footer className="play-prose__meta">
            {legalLine()}
            {" · "}
            Last updated {LEGAL.privacyUpdated}
          </footer>
        </article>
      </main>
    </div>
  );
}
