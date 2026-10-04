import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { rewardsCampaignAdmin } from "@/lib/messaging/rewards-campaign-admin";
import { CampaignWorkspace } from "./CampaignWorkspace";
import "./campaigns.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign drafts · Rewards", robots: { index: false, follow: false } };

export default async function RewardsCampaignsPage() {
  const state = await rewardsCampaignAdmin.workspace();
  return <div className="rc-workspace">
    <div className="rw-page-heading"><div><p className="rw-kicker">Daily workspace · Campaigns</p><h1 className="rw-page-title">A clear message. A considered choice.</h1><p className="rw-muted">Prepare a Rewards message, review the preview and explicitly queue one verified member.</p></div><Link href="/admin/rewards/messages" className="rw-button rw-button-secondary"><ArrowLeft size={16} aria-hidden />Messaging</Link></div>
    {state.state !== "ready" ? <section className="rw-panel" role="alert"><h2>Super Admin access required</h2><p className="rw-muted">A current Rewards session and active Super Admin grant are required to open campaign drafts.</p></section>
      : <CampaignWorkspace previewEnabled={state.previewEnabled} enqueueEnabled={state.enqueueEnabled} />}
  </div>;
}
