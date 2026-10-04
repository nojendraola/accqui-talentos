import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { REWARDS_POLICIES, REWARDS_POLICY_VERSION, isRewardsPolicySlug } from "@/lib/legal/rewards-policies";
import { CookieSettings } from "@/components/legal/EssentialCookieNotice";
import { LEGAL } from "@/lib/legal";

export function generateStaticParams() { return Object.keys(REWARDS_POLICIES).map((document) => ({ document })); }
export async function generateMetadata({ params }: { params: Promise<{ document: string }> }): Promise<Metadata> {
  const { document } = await params;
  return { title: isRewardsPolicySlug(document) ? REWARDS_POLICIES[document].title : "Policy not found", robots: { index: false, follow: false } };
}
export default async function PolicyPage({ params }: { params: Promise<{ document: string }> }) {
  const { document } = await params;
  if (!isRewardsPolicySlug(document)) notFound();
  const policy = REWARDS_POLICIES[document];
  return <article className="legal-document"><Link href="/legal" className="market-back">← All policies</Link>
    <header className="legal-heading"><span className="market-kicker">Rewards &amp; Events · draft {REWARDS_POLICY_VERSION}</span><h1>{policy.title}</h1><p>{policy.summary}</p></header>
    {document === "privacy" || document === "terms" ? <p className="legal-identity">{LEGAL.legalName} · <Link href="/legal/company-information">Company information</Link> · <a href="mailto:support@accqui.com">support@accqui.com</a></p> : null}
    <nav className="legal-contents" aria-label="On this page">{policy.sections.map((section) => <a key={section.id} href={`#${section.id}`}>{section.title}</a>)}</nav>
    {policy.sections.map((section) => <section id={section.id} key={section.id}><h2>{section.title}</h2>{section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</section>)}
    {document === "cookies" ? <CookieSettings /> : null}
    {document === "privacy" ? <p><Link href="/account-deletion">Account deletion</Link> · <a href="https://ico.org.uk/make-a-complaint/">Complain to the ICO</a></p> : null}
    {document === "company-information" ? <p><a href="https://ico.org.uk/ESDWebPages/Entry/ZC164267">View our entry in the official ICO register</a></p> : null}
    {document === "refunds" ? <a className="market-button market-button--ink" href="mailto:support@accqui.com?subject=Event%20booking%20support">Contact booking support</a> : null}
  </article>;
}
