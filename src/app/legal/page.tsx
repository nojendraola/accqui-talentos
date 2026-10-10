import Link from "next/link";
import type { Metadata } from "next";
import { REWARDS_POLICIES } from "@/lib/legal/rewards-policies";

export const metadata: Metadata = { title: "Rewards & Events policies", robots: { index: false, follow: false } };
export default function PolicyHub() {
  return <><header className="legal-heading"><span className="market-kicker">The clear part</span><h1>Know where<br />you stand.</h1><p>Your rewards, your tickets, your data. Plain-English policies for Accqui Rewards and Events. The new app credit sections describe a planned model pending launch and policy review; they do not replace previously accepted terms.</p></header>
    <div className="legal-grid">{Object.entries(REWARDS_POLICIES).map(([slug, doc]) => <Link className="legal-card" key={slug} href={`/legal/${slug}`}><h2>{doc.title}</h2><p>{doc.summary}</p><span>Read policy <span aria-hidden>↗</span></span></Link>)}</div>
    <p className="legal-separate">Looking for Careers or another product? Their existing <Link href="/privacy">privacy notice</Link> and <Link href="/terms">terms</Link> remain separate.</p></>;
}
