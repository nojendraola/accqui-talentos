import type { Metadata } from "next";
import Link from "next/link";
import { buildMetadata } from "@/lib/seo";
import { PublicNav } from "@/components/marketing/PublicNav";

// /heard — the public face of the listening loop. The footer links here as
// "What we heard", so this page must answer that title honestly. Today the
// honest answer is: the loop exists, the first stories are being read, and
// the first write-up isn't published yet. This page says exactly that.
//
// Doctrine (same as src/lib/legal.ts real-facts slots): NO fabricated
// insights, NO placeholder editions, NO implied cadence. When a real
// edition exists, it gets added here deliberately — never scaffolded
// in advance.

export const metadata: Metadata = buildMetadata({
  title: "What we heard",
  description:
    "How renters' stories become public learning: a person reads every story, and what we learn is published here. The first edition will be drawn from the first stories renters share.",
  path: "/heard",
});

export default function HeardPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main">
        <article className="play-prose">
          <header className="play-prose__header">
            <p className="play-prose__lede">From the stories renters tell us</p>
            <h1 className="play-prose__h1">What we heard.</h1>
          </header>

          <p>
            We&apos;re building Accqui by listening first, and this page is
            where the listening shows. When renters tell us what happened to
            them, what we learn from it belongs back with renters — not in a
            private document.
          </p>

          <h2>How it works</h2>
          <ul>
            <li>
              You tell us what renting has been like for you — anonymously if
              you want.
            </li>
            <li>A person reads it. Every story, properly.</li>
            <li>
              What we learn is published here, in plain words — patterns,
              never names, never anything that could identify a person or a
              home.
            </li>
            <li>People who asked to be kept in the loop hear first.</li>
          </ul>

          <h2>What&apos;s here today</h2>
          <p>
            Nothing yet — and we&apos;d rather tell you that than dress this
            page up. The first edition will be drawn from the first stories
            renters share, and when it&apos;s ready it will appear here. We
            won&apos;t promise a date, because we don&apos;t know one.
          </p>
          <p>
            One more thing worth saying plainly: nothing appears here without
            the writer&apos;s permission. Sharing a story and agreeing to be
            quoted are separate choices, and we keep them separate.
          </p>

          <h2>Add what you know</h2>
          <p>
            If you&apos;ve rented, you know things we need to know — the
            things you only found out after you&apos;d signed. It takes a few
            minutes. No account, no name needed.
          </p>
          <p>
            <Link href="/story">Share your renting story →</Link>
          </p>

          <footer className="play-prose__meta">
            A person reads every story ·{" "}
            <a href="mailto:hello@accqui.com">hello@accqui.com</a>
          </footer>
        </article>
      </main>
    </div>
  );
}
