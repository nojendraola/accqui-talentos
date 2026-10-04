import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks = vi.hoisted(() => ({ enabled: vi.fn(), listPrivacy: vi.fn(), listChallenges: vi.fn(), readPrivacy: vi.fn(), readChallenge: vi.fn() }));
vi.mock("@/lib/rewards/evidence-cases-transport", () => ({ evidenceCasesEnabled: mocks.enabled,
  evidenceCasesTransport: { listPrivacy: mocks.listPrivacy, listChallenges: mocks.listChallenges, readPrivacy: mocks.readPrivacy, readChallenge: mocks.readChallenge },
  EvidenceCasesError: class extends Error { constructor(readonly code: string) { super("Safe refusal"); } } }));
vi.mock("@/app/app/rent/cases/actions", () => ({ memberCaseAction: async () => ({ status: "failed", requestId: "", message: "Stub" }) }));
vi.mock("@/app/admin/rewards/privacy-cases/actions", () => ({ privacyAssessmentAction: async () => ({ status: "failed", requestId: "", message: "Stub" }) }));
vi.mock("@/app/admin/rewards/rent-challenges/actions", () => ({ challengeTransitionAction: async () => ({ status: "failed", requestId: "", message: "Stub" }) }));
import MemberPage from "@/app/app/rent/cases/page";
import PrivacyAdminPage from "@/app/admin/rewards/privacy-cases/page";
import ChallengeAdminPage from "@/app/admin/rewards/rent-challenges/page";
import { privacy, challenge, memberId, evidenceId, caseId, event } from "./evidence-cases-fixtures";
const { events: _events, ...summary } = privacy; void _events;
beforeEach(() => { vi.resetAllMocks(); mocks.enabled.mockReturnValue(true); mocks.listPrivacy.mockResolvedValue({ items: [summary] }); mocks.listChallenges.mockResolvedValue({ items: [challenge], nextCursor: caseId }); mocks.readPrivacy.mockResolvedValue(privacy); mocks.readChallenge.mockResolvedValue(challenge); });
describe("private case route surfaces", () => {
  it("renders honest default-off states without any case reads", async () => {
    mocks.enabled.mockReturnValue(false);
    for (const page of [MemberPage, PrivacyAdminPage, ChallengeAdminPage]) { const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({}) })); expect(html).toContain("switched off"); expect(html).not.toContain("<form"); }
    expect(mocks.listPrivacy).not.toHaveBeenCalled(); expect(mocks.listChallenges).not.toHaveBeenCalled();
  });
  it("never makes a global privacy query or substitutes an empty queue for failure", async () => {
    expect(renderToStaticMarkup(await PrivacyAdminPage({ searchParams: Promise.resolve({}) }))).toContain("No member is selected"); expect(mocks.listPrivacy).not.toHaveBeenCalled();
    mocks.listPrivacy.mockRejectedValue(new Error("private credential diagnostic")); const html = renderToStaticMarkup(await PrivacyAdminPage({ searchParams: Promise.resolve({ memberId }) }));
    expect(mocks.listPrivacy).toHaveBeenCalledWith(memberId); expect(html).toContain("temporarily unavailable"); expect(html).not.toContain("private credential"); expect(html).not.toContain("No privacy requests were returned");
  });
  it("uses strict prefixes/bindings and no read for malformed or mixed member requests", async () => {
    for (const query of [{ privacyCaseId: caseId }, { challengeCaseId: caseId, privacyCaseId: caseId, privacyEvidenceId: evidenceId }, { evidenceId: [evidenceId, memberId] }, { memberId }, { cursor: "../all" }]) {
      expect(renderToStaticMarkup(await MemberPage({ searchParams: Promise.resolve(query) }))).toContain("exact UUID");
    }
    expect(mocks.readPrivacy).not.toHaveBeenCalled(); expect(mocks.readChallenge).not.toHaveBeenCalled(); expect(mocks.listPrivacy).not.toHaveBeenCalled();
  });
  it("shows member create forms and existing strict case links with no bearer/documents", async () => {
    const html = renderToStaticMarkup(await MemberPage({ searchParams: Promise.resolve({ evidenceId }) }));
    expect(html).toContain("privacy_request"); expect(html).toContain("challenge_open"); expect(html).toContain("privacyCaseId="); expect(html).toContain("challengeCaseId="); expect(html).not.toMatch(/type="file"|Bearer |operatorRef|ep1:/); expect(html).toContain("No uploads");
  });
  it("shows only state-appropriate member privacy responses and never offers rent response/upload", async () => {
    mocks.readPrivacy.mockResolvedValue({ ...privacy, revision: 1, status: "retain_with_reason", events: [event] });
    const html = renderToStaticMarkup(await MemberPage({ searchParams: Promise.resolve({ privacyEvidenceId: evidenceId, privacyCaseId: caseId }) })); expect(html).toContain("appeal_requested"); expect(html).not.toContain("privacy_assessment"); expect(html).not.toContain("ep1:");
    mocks.readChallenge.mockResolvedValue({ ...challenge, state: "information_requested", latestExplanation: "Please provide context." });
    const rentHtml = renderToStaticMarkup(await MemberPage({ searchParams: Promise.resolve({ challengeCaseId: caseId }) })); expect(rentHtml).toContain("approved support channel"); expect(rentHtml).not.toContain("<form");
  });
  it("binds admin privacy controls to the exact member/evidence/case and current revision", async () => {
    const html = renderToStaticMarkup(await PrivacyAdminPage({ searchParams: Promise.resolve({ memberId, evidenceId, caseId }) }));
    expect(mocks.readPrivacy).toHaveBeenCalledWith(evidenceId, caseId, memberId); expect(html).toContain("privacy_assessment"); expect(html).toContain("approval assessment only"); expect(html).not.toContain("challenge_transition"); expect(html).toContain('name="expectedRevision" value="0"');
  });
  it("uses a bounded admin rent queue, offers only triage initially and no resolved mutations", async () => {
    await ChallengeAdminPage({ searchParams: Promise.resolve({ cursor: caseId }) }); expect(mocks.listChallenges).toHaveBeenCalledWith(true, caseId);
    let html = renderToStaticMarkup(await ChallengeAdminPage({ searchParams: Promise.resolve({ memberId, evidenceId, caseId }) })); expect(html).toContain('name="action" value="triage"'); expect(html).not.toContain('value="resolve"');
    mocks.readChallenge.mockResolvedValue({ ...challenge, state: "triaged", latestExplanation: "Ready for the review." });
    html = renderToStaticMarkup(await ChallengeAdminPage({ searchParams: Promise.resolve({ memberId, evidenceId, caseId }) })); expect(html).toContain('value="request_information"'); expect(html).toContain('value="resolve"');
    mocks.readChallenge.mockResolvedValue({ ...challenge, state: "resolved", disposition: "no_change", latestExplanation: "Review has concluded." });
    html = renderToStaticMarkup(await ChallengeAdminPage({ searchParams: Promise.resolve({ memberId, evidenceId, caseId }) })); expect(html).toContain("No further transition"); expect(html).not.toContain("<form");
  });
});
