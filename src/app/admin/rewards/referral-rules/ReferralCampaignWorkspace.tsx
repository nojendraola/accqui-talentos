import { randomUUID } from "node:crypto";
import { referralCampaignTransport, referralCampaignsEnabled, ReferralCampaignTransportError } from "@/lib/rewards/referral-campaign-transport";
import { ReferralCampaignEditor } from "./ReferralCampaignEditor";
import type { ReferralCampaign } from "@/lib/rewards/referral-campaign-contract";

export async function ReferralCampaignWorkspace() {
  // Default-off render makes no credential or downstream request. The existing
  // timing-only planner remains separate and does not imply persistence.
  if (!referralCampaignsEnabled()) return null;
  let campaigns: ReferralCampaign[] | undefined, forbidden = false;
  try { ({ campaigns } = await referralCampaignTransport.list()); }
  catch (error) { forbidden = error instanceof ReferralCampaignTransportError && error.code === "forbidden"; }
  if (campaigns) return <ReferralCampaignEditor campaigns={campaigns} campaignId={randomUUID()} requestId={randomUUID()}
    pauseRequestIds={Object.fromEntries(campaigns.map(item => [`${item.terms.campaignId}:${item.terms.campaignVersion}`, randomUUID()]))} />;
  return <section className="rw-panel rr-timing" role="alert"><h2>{forbidden ? "Super Admin campaign access required" : "Saved campaigns are unavailable"}</h2>
    <p className="rw-muted">No campaign, enrollment, budget or awarded points were inferred. Reload after the current session and private API configuration are verified.</p></section>;
}
