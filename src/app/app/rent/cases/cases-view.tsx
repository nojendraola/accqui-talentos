import "server-only";
import Link from "next/link";
import { EvidenceCasesPanel, type CaseField } from "@/components/rewards/EvidenceCasesPanel";
import { caseLabel, caseLink, privacyCategory, type CaseActionState, type PrivacyCase, type PrivacySummary, type RentChallenge } from "@/lib/rewards/evidence-cases-contract";
import { EvidenceCasesError } from "@/lib/rewards/evidence-cases-transport";
import "./evidence-cases.css";

type Action = (previous: unknown, form: FormData) => Promise<CaseActionState>;
export async function readCaseResult<T>(read: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: unknown }> {
  try { return { ok: true, data: await read() }; } catch (error) { return { ok: false, error }; }
}
const options = (values: readonly string[]) => values.map((value) => ({ value, label: caseLabel(value) }));
const reference: CaseField = { name: "requestReference", label: "Information / request reference (UUID)", hint: "Reference an existing support record when supplying information. This form does not accept or upload documents." };
const evidenceField: CaseField = { name: "evidenceId", label: "Your evidence reference (UUID)", hint: "Use the reference from your rent evidence record. Ownership is checked by the API, not by this form." };
const date = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC";

export function CasesHeading({ title, description, admin = false }: { title: string; description: string; admin?: boolean }) {
  return <header className="rw-case-heading"><p className="rw-case-kicker">{admin ? "Private case operations" : "Your rent · Your records"}</p><h1>{title}</h1><p className="rw-case-muted">{description}</p><Link className="rw-case-link" href={admin ? "/admin/rewards" : "/app/rent"} prefetch={false}>{admin ? "Back to workspace" : "Back to rent"}</Link></header>;
}
export function CaseNotice({ children }: { children: React.ReactNode }) { return <p className="rw-case-notice" role="status">{children}</p>; }
export function CaseReadError({ error }: { error: unknown }) {
  const code = error instanceof EvidenceCasesError ? error.code : "unavailable";
  return <CaseNotice>{code === "disabled" ? "This case service is switched off in this environment. No records were requested."
    : code === "forbidden" ? "A current verified GCP session and the required active account authority are needed to view these cases."
    : code === "invalid" ? "Use the exact UUID references for this case. No records were requested."
    : code === "missing" ? "This exact case is unavailable to this account."
    : "Case records are temporarily unavailable. No empty queue or successful outcome is assumed. Refresh to try again."}</CaseNotice>;
}
export function NewPrivacyRequest({ evidenceId, action }: { evidenceId?: string; action: Action }) {
  return <EvidenceCasesPanel title="Request a privacy assessment" description="Ask for an individual assessment of your own rent evidence. A request does not erase evidence, release a hold or change points."
    submitLabel="Submit privacy request" operation="privacy_request" requestId={crypto.randomUUID()} action={action}
    fixed={{ requestReference: crypto.randomUUID(), ...(evidenceId ? { evidenceId } : {}) }} fields={[...(evidenceId ? [] : [evidenceField]), { name: "category", label: "Reason for this request", options: options(privacyCategory.options) }]} />;
}
export function NewChallenge({ evidenceId, action }: { evidenceId?: string; action: Action }) {
  return <EvidenceCasesPanel title="Challenge a rent evidence decision" description="Ask for an explanation of a decided submission. One challenge is allowed per evidence record. This is not a document upload or a points appeal override."
    submitLabel="Open rent challenge" operation="challenge_open" requestId={crypto.randomUUID()} action={action}
    fixed={evidenceId ? { evidenceId } : {}} fields={[...(evidenceId ? [] : [evidenceField]), { name: "explanation", label: "What would you like reviewed?", explanation: true }]} />;
}
export function PrivacyList({ items, admin = false }: { items: PrivacySummary[]; admin?: boolean }) {
  return <section className="rw-case-panel"><h2>Privacy requests</h2>{items.length ? <ul className="rw-case-records">{items.map((item) => <li key={item.id}><span className="rw-case-pill">{caseLabel(item.status)}</span><Link className="rw-case-link" href={caseLink("privacy", item, admin)} prefetch={false}>Privacy case {item.id}</Link><span className="rw-case-muted">{caseLabel(item.category)} · Revision {item.revision} · {date(item.createdAt)}</span></li>)}</ul> : <p className="rw-case-muted">No privacy requests were returned for this account.</p>}
    <p className="rw-case-muted">Up to 25 cases are shown. {items.length === 25 ? "This list may be truncated; the API does not provide a global reader or a next-page cursor." : "There is no global privacy case search."}</p></section>;
}
export function ChallengeList({ items, nextCursor, admin = false }: { items: RentChallenge[]; nextCursor?: string; admin?: boolean }) {
  return <section className="rw-case-panel"><h2>{admin ? "Bounded challenge queue" : "Rent challenges"}</h2>{items.length ? <ul className="rw-case-records">{items.map((item) => <li key={item.id}><span className="rw-case-pill">{caseLabel(item.state)}</span><Link className="rw-case-link" href={caseLink("challenge", item, admin)} prefetch={false}>Rent challenge {item.id}</Link><span className="rw-case-muted">Submission: {caseLabel(item.submissionStatus)} · Updated {date(item.updatedAt)}</span></li>)}</ul> : <p className="rw-case-muted">No challenges were returned on this page.</p>}
    <p className="rw-case-muted">Up to 25 cases per page, ordered by case reference, not chronology. No queue total is inferred.</p>{nextCursor && <Link className="rw-case-link" prefetch={false} href={`${admin ? "/admin/rewards/rent-challenges" : "/app/rent/cases"}?cursor=${nextCursor}`}>Next page of challenges</Link>}</section>;
}
export function PrivacyDetail({ item, admin = false, action }: { item: PrivacyCase; admin?: boolean; action: Action }) {
  const fixed = { evidenceId: item.evidenceId, caseId: item.id, expectedRevision: String(item.revision), ...(admin ? { memberId: item.memberId } : {}) };
  return <><section className="rw-case-panel"><h2>Privacy case · {caseLabel(item.status)}</h2><dl className="rw-case-details"><dt>Case reference</dt><dd>{item.id}</dd><dt>Evidence reference</dt><dd>{item.evidenceId}</dd>{admin && <><dt>Member reference</dt><dd>{item.memberId}</dd></>}<dt>Current revision</dt><dd>{item.revision}</dd><dt>Request reason</dt><dd>{caseLabel(item.category)}</dd></dl>
    <CaseNotice>No deletion is permitted by this case record. Approval records an assessment only; any erasure remains a separately governed process.</CaseNotice>
    <h2>Recorded assessments & responses</h2>{item.events.length ? <ol className="rw-case-records">{item.events.map((event) => <li key={event.id}><strong>Revision {event.revision}: {caseLabel(event.action)}</strong><span className="rw-case-muted">{date(event.recordedAt)}{event.category ? ` · ${caseLabel(event.category)}` : ""}{event.reasonCode ? ` · ${caseLabel(event.reasonCode)}` : ""}</span><span className="rw-case-muted">Request reference: {event.requestReference}{event.reasonReference ? ` · Reason reference: ${event.reasonReference}` : ""}</span></li>)}</ol> : <p className="rw-case-muted">Request recorded; no assessment has been recorded.</p>}</section>
    {item.revision >= 100 ? <CaseNotice>This case has reached its event limit. No further update can be submitted here.</CaseNotice>
      : admin ? <div className="rw-case-grid">
        <EvidenceCasesPanel title="Request more information" description="Record an exact, referenced information request. Do not request document access through this surface." operation="privacy_assessment" submitLabel="Record information request" action={action} requestId={crypto.randomUUID()} fixed={{ ...fixed, decision: "request_more_information", category: "information_required" }} fields={[{ name: "reasonCode", label: "Information needed", options: options(["scope_confirmation_required", "assessment_material_required"]) }, { name: "reasonReference", label: "Reason record reference (UUID)" }, reference]} />
        <EvidenceCasesPanel title="Retain with a record-specific reason" description="Record the assessed necessity. This does not create, remove or override a hold." operation="privacy_assessment" submitLabel="Record retention assessment" action={action} requestId={crypto.randomUUID()} fixed={{ ...fixed, decision: "retain_with_reason", reasonCode: "record_specific_necessity" }} fields={[{ name: "category", label: "Retention basis", options: options(["legal_requirement", "active_dispute", "fraud_investigation", "necessary_processing"]) }, { name: "reasonReference", label: "Necessity record reference (UUID)" }, reference]} />
        <EvidenceCasesPanel title="Approve individual erasure assessment" description="Record an approval assessment only. Evidence is not erased and no ledger entry is changed by this action." operation="privacy_assessment" submitLabel="Record approval assessment only" action={action} requestId={crypto.randomUUID()} fixed={{ ...fixed, decision: "approve_erasure", category: "individual_erasure", reasonCode: "record_specific_erasure_approved" }} fields={[{ name: "reasonReference", label: "Assessment record reference (UUID)" }, reference]} />
      </div> : item.status === "request_more_information" || item.status === "retain_with_reason" ? <EvidenceCasesPanel title={item.status === "request_more_information" ? "Reference information you have provided" : "Request an appeal"} description="Use an existing support record reference. This surface cannot send or upload documents, and it does not confirm that supporting information has been reviewed."
        operation="privacy_response" submitLabel="Record response" action={action} requestId={crypto.randomUUID()} fixed={{ ...fixed, action: item.status === "request_more_information" ? "information_provided" : "appeal_requested" }} fields={[reference]} />
        : <CaseNotice>No member response is available for the current case status. Refresh this case to see a later assessment.</CaseNotice>}</>;
}
export function ChallengeDetail({ item, admin = false, action }: { item: RentChallenge; admin?: boolean; action: Action }) {
  const fixed = { memberId: item.memberId, evidenceId: item.evidenceId, caseId: item.id, expectedUpdatedAt: item.updatedAt };
  return <><section className="rw-case-panel"><h2>Rent challenge · {caseLabel(item.state)}</h2><dl className="rw-case-details"><dt>Case reference</dt><dd>{item.id}</dd><dt>Evidence reference</dt><dd>{item.evidenceId}</dd>{admin && <><dt>Member reference</dt><dd>{item.memberId}</dd></>}<dt>Submission decision</dt><dd>{caseLabel(item.submissionStatus)} · {date(item.submissionDecidedAt)}</dd><dt>Last updated</dt><dd>{date(item.updatedAt)}</dd><dt>Disposition</dt><dd>{item.disposition ? caseLabel(item.disposition) : "Not resolved"}</dd></dl><h2>Member explanation</h2><p className="rw-case-explanation">{item.explanation}</p><h2>Latest review explanation</h2><p className="rw-case-explanation">{item.latestExplanation ?? "No review explanation has been recorded."}</p><CaseNotice>This case records explanations only. No points awards, ledger override, document access or rent re-verification are available here.</CaseNotice></section>
    {!admin ? <CaseNotice>{item.state === "information_requested" ? "Further information has been requested. Use the approved support channel with this case reference; there is no member information-upload or response endpoint here." : "You can read the current explanation here. Refresh to check for a later review; opening a challenge does not change your submission decision."}</CaseNotice>
      : item.state === "resolved" ? <CaseNotice>This challenge is resolved. No further transition is available.</CaseNotice>
        : <div className="rw-case-grid">{(item.state === "opened" ? ["triage"] : ["request_information", "resolve"]).map((operation) => <EvidenceCasesPanel key={operation} title={caseLabel(operation)} description="Explain the review without pasting documents, storage handles or unnecessary personal data. No awards or re-verification are performed."
          operation="challenge_transition" submitLabel={`Record ${caseLabel(operation).toLowerCase()}`} action={action} requestId={crypto.randomUUID()} fixed={{ ...fixed, action: operation }} fields={[{ name: "explanation", label: "Review explanation", explanation: true }, ...(operation === "resolve" ? [{ name: "disposition", label: "Resolution", options: options(["explained", "no_change", "reverification_recommended"]) }] : [])]} />)}</div>}</>;
}
