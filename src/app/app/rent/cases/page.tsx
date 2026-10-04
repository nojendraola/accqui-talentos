import type { Metadata } from "next";
import { caseUuid } from "@/lib/rewards/evidence-cases-contract";
import { evidenceCasesEnabled, evidenceCasesTransport, EvidenceCasesError } from "@/lib/rewards/evidence-cases-transport";
import { memberCaseAction } from "./actions";
import { CasesHeading, CaseNotice, CaseReadError, NewPrivacyRequest, NewChallenge, PrivacyList, ChallengeList, PrivacyDetail, ChallengeDetail, readCaseResult } from "./cases-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Private rent cases", robots: { index: false, follow: false } };
type Query = Record<string, string | string[] | undefined>;
export default async function MemberCasesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const heading = <CasesHeading title="A clear path to review." description="Private requests and explanations for your own rent evidence. No uploads, automatic erasure or points overrides." />;
  const allowed = ["evidenceId", "privacyEvidenceId", "privacyCaseId", "challengeCaseId", "cursor"];
  if (Object.keys(query).some((key) => !allowed.includes(key) || !caseUuid.safeParse(query[key]).success)
    || Boolean(query.privacyCaseId) !== Boolean(query.privacyEvidenceId)
    || (query.privacyCaseId && query.challengeCaseId)) return <div className="rw-cases">{heading}<CaseReadError error={new EvidenceCasesError("invalid")} /></div>;
  const evidenceId = query.evidenceId ? caseUuid.parse(query.evidenceId) : undefined;
  if (query.privacyCaseId) {
    const result = await readCaseResult(() => evidenceCasesTransport.readPrivacy(caseUuid.parse(query.privacyEvidenceId), caseUuid.parse(query.privacyCaseId)));
    return <div className="rw-cases">{heading}{result.ok ? <PrivacyDetail item={result.data} action={memberCaseAction} /> : <CaseReadError error={result.error} />}</div>;
  }
  if (query.challengeCaseId) {
    const result = await readCaseResult(() => evidenceCasesTransport.readChallenge(caseUuid.parse(query.challengeCaseId)));
    return <div className="rw-cases">{heading}{result.ok ? <ChallengeDetail item={result.data} action={memberCaseAction} /> : <CaseReadError error={result.error} />}</div>;
  }
  async function privacy() {
    if (!evidenceCasesEnabled("privacy")) return <CaseNotice>Privacy case requests are switched off in this environment.</CaseNotice>;
    const result = await readCaseResult(() => evidenceCasesTransport.listPrivacy());
    return result.ok ? <><NewPrivacyRequest evidenceId={evidenceId} action={memberCaseAction} /><PrivacyList items={result.data.items} /></> : <CaseReadError error={result.error} />;
  }
  async function challenges() {
    if (!evidenceCasesEnabled("challenge")) return <CaseNotice>Rent challenges are switched off in this environment.</CaseNotice>;
    const result = await readCaseResult(() => evidenceCasesTransport.listChallenges(false, query.cursor ? caseUuid.parse(query.cursor) : undefined));
    return result.ok ? <><NewChallenge evidenceId={evidenceId} action={memberCaseAction} /><ChallengeList {...result.data} /></> : <CaseReadError error={result.error} />;
  }
  const [privacyPanel, challengePanel] = await Promise.all([privacy(), challenges()]);
  return <div className="rw-cases">{heading}{evidenceId && <CaseNotice>Evidence reference: {evidenceId}. The API checks that this belongs to your account.</CaseNotice>}<div className="rw-case-grid"><div>{privacyPanel}</div><div>{challengePanel}</div></div></div>;
}
