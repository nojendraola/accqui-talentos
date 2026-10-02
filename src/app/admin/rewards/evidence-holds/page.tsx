import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { evidenceHoldsEnabled, evidenceHoldsObservedAt, EvidenceHoldTransportError, listEvidenceHolds } from "@/lib/rewards/evidence-holds";
import { EvidenceHoldsQueue } from "./EvidenceHoldsQueue";
import { EvidenceHoldForm } from "./EvidenceHoldForm";
import "./evidence-holds.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Evidence holds · Rewards", robots: { index: false, follow: false } };

export default async function EvidenceHoldsPage() {
  const heading = <div className="rw-page-heading"><div><p className="rw-kicker">Privacy & accountable retention</p><h1 className="rw-page-title">Protect the evidence. Review the reason.</h1><p className="rw-muted">Record-specific holds, a clear review queue and an accountable release. Rent documents stay private.</p></div><Link href="/admin/rewards/rent" className="rw-button rw-button-secondary"><ArrowLeft size={15} aria-hidden />Rent evidence</Link></div>;
  if (!evidenceHoldsEnabled()) return <div className="eh-workspace">{heading}<section className="rw-panel eh-state" role="status"><ShieldCheck size={30} aria-hidden /><h2>Evidence hold controls are switched off</h2><p>No queue reader or hold action was attempted. Enabling this workspace requires separate reviewed web and API configuration.</p></section></div>;
  let result;
  try { result = await listEvidenceHolds(); } catch (error) {
    const code = error instanceof EvidenceHoldTransportError ? error.code : "unavailable";
    return <div className="eh-workspace">{heading}<section className="rw-panel eh-state" role="alert"><ShieldCheck size={30} aria-hidden /><h2>{code === "forbidden" ? "Super Admin access required" : code === "disabled" ? "Evidence hold controls are switched off" : "The hold register is unavailable"}</h2><p>{code === "forbidden" ? "Use a current Rewards session with the exact active Super Admin operations grant." : "No hold controls are available until the authoritative register can be confirmed. No example or zero-count data is substituted."}</p></section></div>;
  }
  const requestKeys = Object.fromEntries(result.holds.map((hold) => [hold.id, { review: randomUUID(), release: randomUUID() }]));
  return <div className="eh-workspace">{heading}<p className="eh-notice"><ShieldCheck size={17} aria-hidden />A review date is never an expiry date. Holds remain active until an authorised release. This workspace cannot delete evidence, alter rent awards or expose document contents.</p>
    <EvidenceHoldsQueue holds={result.holds} now={evidenceHoldsObservedAt()} hasMore={result.hasMore} requestKeys={requestKeys} />
    <section className="rw-panel eh-create" aria-labelledby="eh-create-title"><div className="rw-panel-heading"><div><p className="rw-kicker">Exact record · audited operation</p><h2 id="eh-create-title">Create a retention hold</h2></div><ShieldCheck size={21} aria-hidden /></div><p className="rw-muted">Use the exact member and evidence references from the trusted rent record. The service derives the operator; names and email addresses are not case references.</p><EvidenceHoldForm operation="place" requestId={randomUUID()} /></section>
  </div>;
}
