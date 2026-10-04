import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ enabled: vi.fn(), mutate: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/rewards/evidence-cases-transport", () => ({ evidenceCasesEnabled: mocks.enabled, evidenceCasesTransport: { mutate: mocks.mutate }, EvidenceCasesError: class extends Error { constructor(readonly code: string) { super("Safe refusal"); } } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { memberCaseAction } from "@/app/app/rent/cases/actions";
import { privacyAssessmentAction } from "@/app/admin/rewards/privacy-cases/actions";
import { challengeTransitionAction } from "@/app/admin/rewards/rent-challenges/actions";
import { EvidenceCasesError } from "@/lib/rewards/evidence-cases-transport";
import { privacy, challenge, mutation, transition, event, memberId, evidenceId, caseId, requestId, referenceId } from "./evidence-cases-fixtures";
const initial = { status: "idle", message: "", requestId };
function form(input: Record<string, unknown> = mutation) { const data = new FormData(); for (const [key, value] of Object.entries(input)) data.set(key, String(value)); return data; }
const assessment = { operation: "privacy_assessment", requestId, memberId, evidenceId, caseId, expectedRevision: 0, decision: event.action, category: event.category, reasonCode: event.reasonCode, reasonReference: referenceId, requestReference: referenceId };
beforeEach(() => { vi.resetAllMocks(); mocks.enabled.mockReturnValue(true); mocks.mutate.mockResolvedValue(privacy); });
afterEach(() => vi.unstubAllEnvs());
describe("same-origin retry-safe case actions", () => {
  it.each([null, [], "private credential", {}, { ...initial, requestId: "private" }, { ...initial, operatorRef: "forged" }, { ...initial, message: "private".repeat(100) }, { ...initial, submitted: { ...mutation, memberId } }])("does not echo or mutate invalid caller state", async (previous) => {
    const result = await memberCaseAction(previous, form()); expect(result.status).toBe("failed"); expect(JSON.stringify(result)).not.toContain("private"); expect(result.requestId).not.toBe(requestId); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("fails closed with a bounded safe message when disabled", async () => {
    mocks.enabled.mockReturnValue(false); const result = await memberCaseAction({ ...initial, message: "private caller message" }, form());
    expect(result.message).toContain("switched off"); expect(JSON.stringify(result)).not.toContain("private caller"); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it.each([{ ...mutation, memberId }, { ...mutation, actor: "forged" }, { ...mutation, objectPath: "rent-evidence/private" }, { ...mutation, requestId: caseId }, { ...mutation, category: "invented" }, { ...mutation, __extra: "x" }])("rejects extra, invalid or authority-bearing fields", async (value) => {
    expect((await memberCaseAction(initial, form(value))).status).toBe("failed"); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("rejects duplicate/prototype keys, uploads and oversized fields", async () => {
    const repeated = form(); repeated.append("category", "objection");
    const proto = form(); proto.append("__proto__", "ignored?");
    const upload = form(); upload.append("file", new Blob(["private document"]), "private.txt");
    const oversized = form({ ...mutation, category: "x".repeat(5000) });
    for (const data of [repeated, proto, upload, oversized]) expect((await memberCaseAction(initial, data)).status).toBe("failed");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("separates member, privacy admin and challenge admin operations", async () => {
    await memberCaseAction(initial, form(assessment)); await privacyAssessmentAction(initial, form(mutation)); await privacyAssessmentAction(initial, form(transition)); await challengeTransitionAction(initial, form(assessment));
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect((await privacyAssessmentAction(initial, form(assessment))).status).toBe("done"); expect(mocks.enabled).toHaveBeenCalledWith("privacy", true);
    mocks.mutate.mockResolvedValue(challenge); expect((await challengeTransitionAction(initial, form(transition))).status).toBe("done"); expect(mocks.enabled).toHaveBeenCalledWith("challenge", true);
  });
  it("parses only a strict numeric revision and bounded member response", async () => {
    const response = { operation: "privacy_response", requestId, evidenceId, caseId, expectedRevision: "1", action: "appeal_requested", requestReference: referenceId };
    await memberCaseAction(initial, form(response)); expect(mocks.mutate).toHaveBeenCalledWith({ ...response, expectedRevision: 1 }, false);
    mocks.mutate.mockClear(); for (const expectedRevision of ["01", "1.0", "100", "-1", "true", ""]) await memberCaseAction(initial, form({ ...response, expectedRevision })); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("retains stable request and payload on uncertainty, refuses edited retry and replays unchanged", async () => {
    mocks.mutate.mockRejectedValue(new Error("private service diagnostic")); const unknown = await memberCaseAction(initial, form());
    expect(unknown).toMatchObject({ status: "failed", requestId, uncertain: true, submitted: mutation }); expect(JSON.stringify(unknown)).not.toContain("private service"); expect(mocks.revalidate).not.toHaveBeenCalled();
    mocks.mutate.mockClear(); await memberCaseAction(unknown, form({ ...mutation, category: "unlawful_processing" })); expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.mutate.mockResolvedValue(privacy); const confirmed = await memberCaseAction(unknown, form()); expect(confirmed).toMatchObject({ status: "done", message: expect.stringContaining("not erasure") }); expect(mocks.mutate).toHaveBeenCalledWith(mutation, true); expect(confirmed.requestId).not.toBe(requestId); expect(confirmed).not.toHaveProperty("submitted");
  });
  it.each(["origin", "forbidden", "invalid", "conflict", "missing", "disabled"] as const)("does not fabricate success on %s", async (code) => { mocks.mutate.mockRejectedValue(new EvidenceCasesError(code)); const result = await memberCaseAction(initial, form()); expect(result).toMatchObject({ status: "failed", requestId, uncertain: false }); expect(mocks.revalidate).not.toHaveBeenCalled(); });
  it("does not let cache invalidation failure erase a confirmed acknowledgement", async () => { mocks.revalidate.mockImplementation(() => { throw new Error("private diagnostic"); }); expect(await memberCaseAction(initial, form())).toMatchObject({ status: "done", caseLink: expect.stringContaining("privacyCaseId=") }); });
  it("accepts only exact uncertain replay even after a conflict and blocks confirmed request reuse", async () => {
    mocks.mutate.mockRejectedValue(new EvidenceCasesError("conflict")); const result = await memberCaseAction({ ...initial, uncertain: true, submitted: mutation }, form()); expect(result.uncertain).toBe(true);
    mocks.mutate.mockClear(); await memberCaseAction({ ...initial, status: "done" }, form()); expect(mocks.mutate).not.toHaveBeenCalled();
  });
});
