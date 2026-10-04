import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ReferralAttributionPanel } from "@/components/rewards/ReferralAttributionPanel";
import {
  isReferralAttributionEnabled,
  referralCodeSchema,
  referralAttributionSignInHref,
  REFERRAL_REWARDS_NOTICE,
  type ReferralSummary,
} from "@/lib/rewards/referral-attribution-contract";
import { getReferralAttributionSummary, ReferralAttributionError } from "@/lib/rewards/referral-attribution";
import { ReferralCampaignProgress } from "@/components/rewards/ReferralCampaignProgress";
import { referralCampaignsEnabled } from "@/lib/rewards/referral-campaign-transport";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Referrals", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ReferralsPage({ searchParams }: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (!isReferralAttributionEnabled(process.env.REWARDS_REFERRAL_ATTRIBUTION_ENABLED)) notFound();
  const { ref } = await searchParams;
  const parsed = referralCodeSchema.safeParse(ref);
  const incomingCode = parsed.success ? parsed.data : "";
  let summary: ReferralSummary;
  try {
    summary = await getReferralAttributionSummary();
  } catch (error) {
    if (error instanceof ReferralAttributionError && error.reason === "unauthenticated") {
      redirect(referralAttributionSignInHref(incomingCode));
    }
    return <section className="rewards-evidence-history">
      <h1>Referrals</h1>
      <p>{REFERRAL_REWARDS_NOTICE}</p>
      <p role="alert">Referral attribution is temporarily unavailable. We have not submitted a claim from this page.</p>
    </section>;
  }
  return <>
    <div className="rewards-page-head"><div><span>Your invitation</span><h1>Referrals</h1><p>Share your own link, or explicitly record a code someone shared with you.</p></div></div>
    <ReferralAttributionPanel summary={summary} incomingCode={incomingCode} invalidLink={ref !== undefined && !parsed.success} idempotencyKey={randomUUID()} />
    {referralCampaignsEnabled() ? <ReferralCampaignProgress /> : null}
  </>;
}
