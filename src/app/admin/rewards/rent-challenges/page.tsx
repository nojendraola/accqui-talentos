import type { Metadata } from "next";
import { caseUuid } from "@/lib/rewards/evidence-cases-contract";
import { evidenceCasesEnabled, evidenceCasesTransport, EvidenceCasesError } from "@/lib/rewards/evidence-cases-transport";
import { CasesHeading, CaseNotice, CaseReadError, ChallengeList, ChallengeDetail, readCaseResult } from "@/app/app/rent/cases/cases-view";
import { challengeTransitionAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rent challenge explanations", robots: { index: false, follow: false } };
export default async function RentChallengesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const heading = <CasesHeading admin title="Decisions, clearly explained." description="A bounded rent challenge queue. Triage, request information and record a resolution explanation without document access or awards." />;
  if (!evidenceCasesEnabled("challenge", true)) return <div className="rw-cases">{heading}<CaseNotice>Rent challenge controls are switched off in this environment.</CaseNotice></div>;
  const query = await searchParams;
  if (Object.keys(query).some((key) => !["memberId", "evidenceId", "caseId", "cursor"].includes(key) || !caseUuid.safeParse(query[key]).success)
    || ["memberId", "evidenceId", "caseId"].some((key) => Boolean(query[key]) !== Boolean(query.caseId))) return <div className="rw-cases">{heading}<CaseReadError error={new EvidenceCasesError("invalid")} /></div>;
  if (query.caseId) {
    const result = await readCaseResult(() => evidenceCasesTransport.readChallenge(caseUuid.parse(query.caseId), { memberId: caseUuid.parse(query.memberId), evidenceId: caseUuid.parse(query.evidenceId) }));
    return <div className="rw-cases">{heading}{result.ok ? <ChallengeDetail item={result.data} admin action={challengeTransitionAction} /> : <CaseReadError error={result.error} />}</div>;
  }
  const result = await readCaseResult(() => evidenceCasesTransport.listChallenges(true, query.cursor ? caseUuid.parse(query.cursor) : undefined));
  return <div className="rw-cases">{heading}{result.ok ? <ChallengeList {...result.data} admin /> : <CaseReadError error={result.error} />}</div>;
}
