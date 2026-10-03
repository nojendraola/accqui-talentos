import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { referralRulesTransport, ReferralRulesTransportError } from "@/lib/rewards/referral-rules-transport";
import { ReferralRulesWorkspace } from "./ReferralRulesWorkspace";
import type { ReferralRules } from "./contract";
import "./referral-rules.css";
import { ReferralCampaignWorkspace } from "./ReferralCampaignWorkspace";
import { referralCampaignsEnabled } from "@/lib/rewards/referral-campaign-transport";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Referral rule configuration · Rewards", robots: { index: false, follow: false } };
export default async function ReferralRulesPage() {
  let rules: ReferralRules | undefined;
  let code: string = "unavailable";
  try { rules = await referralRulesTransport.get(); }
  catch (error) {
    code = error instanceof ReferralRulesTransportError ? error.code : "unavailable";
  }
  return <div><div className="rw-page-heading"><div><p className="rw-kicker">Daily workspace · Referral rules</p><h1 className="rw-page-title">Define the rule. Inspect the evidence.</h1>
    <p className="rw-muted">Immutable configuration and preview only. Award execution remains unavailable.</p></div></div>
    {rules ? <ReferralRulesWorkspace rules={rules} requestId={randomUUID()} /> : <section className="rw-panel" role="alert">
      <h2>{code === "forbidden" ? "Super Admin access required" : code === "disabled" ? "Referral rule controls are switched off" : "Referral rules are unavailable"}</h2>
      <p className="rw-muted">No configuration, budget, qualification or awarded points have been inferred. A current GCP Rewards Super Admin session and reviewed private API configuration are required.</p></section>}
    {referralCampaignsEnabled() ? <ReferralCampaignWorkspace /> : null}</div>;
}
