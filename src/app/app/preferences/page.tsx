import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { MemberConsentForm } from "@/components/rewards/MemberConsentForm";
import { isMemberConsentFlowEnabled, memberConsentReturnPath } from "@/lib/rewards/consent-flow";
import { getMemberConsentSnapshot, MemberConsentTransportError } from "@/lib/rewards/member-consents";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your choices", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function MemberPreferencesPage({ searchParams }: {
  searchParams: Promise<{ mode?: string; next?: string }>;
}) {
  if (!isMemberConsentFlowEnabled()) notFound();
  const query = await searchParams;
  const mode = query.mode === "onboarding" ? "onboarding" : "preferences";
  const next = memberConsentReturnPath(query.next);
  let snapshot;
  try { snapshot = await getMemberConsentSnapshot(); }
  catch (error) {
    if (error instanceof MemberConsentTransportError && error.code === "authentication") {
      const destination = mode === "onboarding" ? `/app/preferences?mode=onboarding&next=${encodeURIComponent(next)}` : "/app/preferences";
      redirect(`/auth/signin?reauth=1&next=${encodeURIComponent(destination)}`);
    }
    return <section className="rewards-evidence-history"><h1>Your choices</h1><p role="alert">Your current documents and choices could not be loaded. No preference was changed.</p><Link href="/support">Get help</Link></section>;
  }
  if (mode === "onboarding" && snapshot.choices.termsAccepted && snapshot.choices.privacyAcknowledged) redirect(next);
  return <><div className="rewards-page-head"><div><span>Your account, your choice</span><h1>{mode === "onboarding" ? "Before you continue" : "Email preferences"}</h1><p>Promotional emails are optional. Necessary account and service messages remain separate.</p></div></div><MemberConsentForm mode={mode} snapshot={snapshot} next={next} /></>;
}
