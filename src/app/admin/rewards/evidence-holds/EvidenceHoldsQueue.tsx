"use client";

import { useId, useState } from "react";
import { Clock3, ShieldCheck } from "lucide-react";
import { evidenceHoldState, EVIDENCE_HOLD_REASON_LABELS, type EvidenceHold } from "@/lib/rewards/evidence-holds-contract";
import { EvidenceHoldForm } from "./EvidenceHoldForm";

const utc = (value: string) => new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
export function EvidenceHoldsQueue({ holds, now, hasMore, requestKeys }: { holds: EvidenceHold[]; now: number; hasMore: boolean; requestKeys: Record<string, { review: string; release: string }> }) {
  const [filter, setFilter] = useState("active"); const [search, setSearch] = useState(""); const prefix = useId();
  const active = holds.filter((hold) => hold.releasedAt === null);
  const overdue = active.filter((hold) => evidenceHoldState(hold, now) === "overdue");
  const shown = holds.filter((hold) => (filter === "all" || (filter === "active" ? hold.releasedAt === null : evidenceHoldState(hold, now) === filter))
    && `${hold.caseRef} ${hold.memberId} ${hold.evidenceId} ${hold.id}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    <div className="eh-summary" aria-label="Loaded queue summary">
      <div><span><ShieldCheck size={17} aria-hidden />Active holds</span><strong>{active.length}</strong><small>In this loaded queue</small></div>
      <div className={overdue.length ? "eh-summary-overdue" : ""}><span><Clock3 size={17} aria-hidden />Review due</span><strong>{overdue.length}</strong><small>Still protecting the evidence</small></div>
      <div><span>Released holds</span><strong>{holds.length - active.length}</strong><small>History, not deleted documents</small></div>
    </div>
    <section className="rw-panel eh-queue" aria-labelledby="eh-queue-title">
      <div className="rw-panel-heading"><h2 id="eh-queue-title">Review queue</h2><span className="eh-count">{shown.length} shown</span></div>
      <div className="eh-toolbar">
        <label htmlFor={`${prefix}-filter`}>Show<select id={`${prefix}-filter`} value={filter} onChange={(event) => setFilter(event.target.value)}><option value="active">Active holds</option><option value="overdue">Review overdue</option><option value="released">Released</option><option value="all">All loaded holds</option></select></label>
        <label htmlFor={`${prefix}-search`}>Find a case or record<input id={`${prefix}-search`} type="search" value={search} maxLength={160} onChange={(event) => setSearch(event.target.value)} placeholder="Case reference or opaque ID" autoComplete="off" /></label>
      </div>
      {hasMore && <p className="eh-notice" role="status">This is a bounded view of the first {holds.length} records, not the full register. Narrowing this local filter does not search records outside this view.</p>}
      {shown.length === 0 && <div className="eh-empty"><ShieldCheck size={30} aria-hidden /><h3>{holds.length === 0 ? "No holds in this queue" : "No matching holds"}</h3><p>{holds.length === 0 ? "Only confirmed service records appear here. No example cases have been added." : "Try a different filter or opaque case reference."}</p></div>}
      <div className="eh-cases">{shown.map((hold) => {
        const status = evidenceHoldState(hold, now);
        return <article key={hold.id} className="eh-case" aria-labelledby={`hold-${hold.id}`}>
          <div className="eh-case-heading"><div><p className="eh-reason">{EVIDENCE_HOLD_REASON_LABELS[hold.reason]}</p><h3 id={`hold-${hold.id}`}>{hold.caseRef}</h3></div><span className={`eh-badge eh-badge-${status}`}>{status === "overdue" ? "Review overdue · hold active" : status === "active" ? "Hold active" : "Released"}</span></div>
          <dl className="eh-records"><div><dt>Member</dt><dd>{hold.memberId}</dd></div><div><dt>Evidence</dt><dd>{hold.evidenceId}</dd></div><div><dt>Hold reference</dt><dd>{hold.id}</dd></div><div><dt>Accountable owner</dt><dd>{hold.owner}</dd></div><div><dt>Created</dt><dd>{utc(hold.createdAt)}</dd></div><div><dt>Review due</dt><dd>{utc(hold.reviewAt)}</dd></div>{hold.releasedAt && <div><dt>Released</dt><dd>{utc(hold.releasedAt)}</dd></div>}</dl>
          {!hold.releasedAt && <div className="eh-case-actions">
            <details><summary>Review / extend review date</summary><EvidenceHoldForm operation="review" requestId={requestKeys[hold.id].review} hold={hold} /></details>
            <details><summary>Release hold</summary><p className="eh-help">Releasing this hold removes this exception only. It is not an erasure request and does not delete the evidence.</p><EvidenceHoldForm operation="release" requestId={requestKeys[hold.id].release} hold={hold} /></details>
          </div>}
        </article>;
      })}</div>
      <p className="eh-help eh-queue-footnote">Review status is based on this page’s load time. Refresh to reconcile the current register before acting on another case.</p>
    </section>
  </>;
}
