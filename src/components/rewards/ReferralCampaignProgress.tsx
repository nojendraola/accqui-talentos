import Link from "next/link";
import { campaignUtc, type ReferralCampaignProgress } from "@/lib/rewards/referral-campaign-contract";
import { referralCampaignTransport, referralCampaignsEnabled } from "@/lib/rewards/referral-campaign-transport";

export function ReferralCampaignProgressView({ progress }: { progress: ReferralCampaignProgress }) {
  const enrollment = progress.enrollment;
  if (!enrollment) return <section className="rewards-evidence-history"><h2>Your referral campaign</h2><p>You are not enrolled in a referral campaign. Sharing or recording a code alone does not promise points.</p></section>;
  const labels = { qualifying: "Complete your qualifying steps", completion_grace: "Signup is closed. Your shared completion window is still open.",
    qualified: "Qualifying steps recorded. An award is not yet confirmed.", deadline_passed: "The shared completion deadline has passed." };
  return <section className="rewards-evidence-history" aria-labelledby="referral-campaign-progress-heading">
    <h2 id="referral-campaign-progress-heading">Your referral campaign</h2><p role="status">{labels[enrollment.status]}</p>
    <dl><div><dt>Signup deadline</dt><dd>{campaignUtc(enrollment.signupClosesAt)}</dd></div>
      <div><dt>Shared completion deadline</dt><dd>{campaignUtc(enrollment.completionClosesAt)}</dd></div>
      <div><dt>Published referred-member reward</dt><dd>{enrollment.referredPoints.toLocaleString("en-GB")} points, subject to approval and funding</dd></div></dl>
    <ol><li>Verified rent: {enrollment.rentVerified ? "Recorded" : "Not yet recorded"}{!enrollment.rentVerified ? <> · <Link href="/app/rent">Verify your rent</Link></> : null}</li>
      <li>Business-confirmed redemption: {enrollment.businessHonoured ? "Recorded" : "Not yet recorded"}{!enrollment.businessHonoured ? <> · <Link href="/app/discover">Explore partner offers</Link></> : null}</li></ol>
    <p>Every member in this campaign has this same completion deadline—not extra days from signup. Customer redemption alone is not business confirmation or verified spend.</p>
    <p>Progress only. This view does not confirm an award or change your points balance. Independent approval, eligibility, funding and caps still apply.</p>
  </section>;
}
export async function ReferralCampaignProgress() {
  if (!referralCampaignsEnabled()) return null;
  let progress: ReferralCampaignProgress | undefined;
  try { progress = await referralCampaignTransport.progress(); } catch { /* Do not substitute an empty enrollment. */ }
  return progress ? <ReferralCampaignProgressView progress={progress} />
    : <section className="rewards-evidence-history" role="alert"><h2>Your referral campaign</h2><p>Campaign progress is temporarily unavailable. No qualification, deadline or award has been inferred.</p></section>;
}
