import type { Metadata } from "next";
import { caseUuid } from "@/lib/rewards/evidence-cases-contract";
import { evidenceCasesEnabled, evidenceCasesTransport, EvidenceCasesError } from "@/lib/rewards/evidence-cases-transport";
import { CasesHeading, CaseNotice, CaseReadError, PrivacyList, PrivacyDetail, readCaseResult } from "@/app/app/rent/cases/cases-view";
import { privacyAssessmentAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy case assessments", robots: { index: false, follow: false } };
export default async function PrivacyCasesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const heading = <CasesHeading admin title="Individual privacy assessments." description="Exact-member, record-specific review. No global reader, document access, erasure executor or hold override." />;
  if (!evidenceCasesEnabled("privacy", true)) return <div className="rw-cases">{heading}<CaseNotice>Privacy case controls are switched off in this environment.</CaseNotice></div>;
  const query = await searchParams;
  if (Object.keys(query).some((key) => !["memberId", "evidenceId", "caseId"].includes(key) || !caseUuid.safeParse(query[key]).success)
    || Boolean(query.evidenceId) !== Boolean(query.caseId) || (query.caseId && !query.memberId)) return <div className="rw-cases">{heading}<CaseReadError error={new EvidenceCasesError("invalid")} /></div>;
  const search = <section className="rw-case-panel"><h2>Look up one exact member</h2><p className="rw-case-muted">The repository has no global privacy case reader. Enter an exact member UUID from an authorised support record.</p><form method="get" className="rw-case-form"><div className="rw-case-field"><label htmlFor="privacy-member">Member UUID</label><input id="privacy-member" name="memberId" required minLength={36} maxLength={36} autoComplete="off" spellCheck={false} defaultValue={typeof query.memberId === "string" ? query.memberId : ""} /></div><button className="rw-case-button" type="submit">Read this member’s cases</button></form></section>;
  if (!query.memberId) return <div className="rw-cases">{heading}{search}<CaseNotice>No member is selected. No case records have been requested.</CaseNotice></div>;
  const memberId = caseUuid.parse(query.memberId);
  if (query.caseId) {
    const result = await readCaseResult(() => evidenceCasesTransport.readPrivacy(caseUuid.parse(query.evidenceId), caseUuid.parse(query.caseId), memberId));
    return <div className="rw-cases">{heading}{search}{result.ok ? <PrivacyDetail item={result.data} admin action={privacyAssessmentAction} /> : <CaseReadError error={result.error} />}</div>;
  }
  const result = await readCaseResult(() => evidenceCasesTransport.listPrivacy(memberId));
  return <div className="rw-cases">{heading}{search}{result.ok ? <PrivacyList items={result.data.items} admin /> : <CaseReadError error={result.error} />}</div>;
}
