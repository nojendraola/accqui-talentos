import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";

export const metadata: Metadata = {
  title: "Account deleted",
  robots: { index: false, follow: false },
};

export default function AccountDeletedPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav hideSignIn />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">Account and data controls</p>
            <h1 className="play-prose__h1">Your account has been deleted.</h1>
          </header>
          <p>You’ve been signed out. Your points, vouchers, uploaded rent documents and the names you entered have been removed. Records of past points movements are kept without your name or email so every point stays accounted for.</p>
          <p>If you change your mind, you’re welcome to create a new free account at any time. Questions? Email <a href="mailto:hello@accqui.com">hello@accqui.com</a>.</p>
          <p><Link href="/">Return to Accqui</Link></p>
        </article>
      </main>
    </div>
  );
}
