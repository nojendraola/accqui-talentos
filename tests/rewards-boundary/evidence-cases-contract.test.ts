import { describe, expect, it } from "vitest";
import { caseMutationSchema, caseUuid, challengeSchema, privacyCaseSchema, caseLink } from "@/lib/rewards/evidence-cases-contract";
import { challenge, privacy, event, mutation, transition, memberId, evidenceId, caseId, requestId, referenceId } from "./evidence-cases-fixtures";
describe("strict private case contracts", () => {
  it("accepts published DTOs and canonicalises UUIDs", () => {
    expect(privacyCaseSchema.parse(privacy)).toEqual(privacy); expect(challengeSchema.parse(challenge)).toEqual(challenge);
    expect(caseUuid.parse("ABCDEF12-1234-4000-8000-000000000001")).toBe("abcdef12-1234-4000-8000-000000000001");
    expect(privacyCaseSchema.parse({ ...privacy, revision: 1, status: event.action, events: [event] }).revision).toBe(1);
  });
  it.each(["", "not-a-uuid", "00000000-0000-0000-0000-000000000000", `${caseId}\n`, "../member"])("rejects unsafe UUID %s", (value) => expect(caseUuid.safeParse(value).success).toBe(false));
  it.each([{ ...privacy, deletionPermitted: true }, { ...privacy, documentUrl: "https://private.test" }, { ...privacy, createdAt: "2026-10-01" },
    { ...privacy, revision: 1 }, { ...privacy, events: [event] }, { ...privacy, revision: 1, status: event.action, events: [{ ...event, expectedRevision: 1 }] },
    { ...privacy, revision: 1, status: event.action, events: [{ ...event, category: "individual_erasure" }] },
    { ...privacy, revision: 1, status: "information_provided", events: [{ ...event, action: "information_provided" }] },
  ])("rejects expanded or incoherent privacy projections", (value) => expect(privacyCaseSchema.safeParse(value).success).toBe(false));
  it.each(["short", " leading explanation", "Explanation with\nnewline", "Please see https://example.test", "Read gs://bucket/object", "Read rent-evidence/private", "<b>Explanation</b>", "x".repeat(1001)])("rejects unsafe challenge explanation", (explanation) => expect(challengeSchema.safeParse({ ...challenge, explanation }).success).toBe(false));
  it("requires coherent assessment and resolution inputs without authority or executor fields", () => {
    const assess = { operation: "privacy_assessment", requestId, memberId, evidenceId, caseId, expectedRevision: 0,
      decision: "approve_erasure", category: "individual_erasure", reasonCode: "record_specific_erasure_approved", reasonReference: referenceId, requestReference: referenceId };
    expect(caseMutationSchema.safeParse(assess).success).toBe(true);
    for (const value of [{ ...assess, category: "legal_requirement" }, { ...assess, expectedRevision: "0" }, { ...assess, expectedRevision: 100 }, { ...assess, operatorRef: "forged" }, { ...mutation, memberId }, { ...transition, disposition: "explained" }]) expect(caseMutationSchema.safeParse(value).success).toBe(false);
    expect(caseMutationSchema.safeParse({ ...transition, action: "resolve", disposition: "no_change" }).success).toBe(true);
    expect(caseMutationSchema.safeParse({ ...transition, action: "resolve" }).success).toBe(false);
  });
  it("keeps privacy/challenge route prefixes and exact bindings separate", () => {
    expect(caseLink("privacy", privacy)).toBe(`/app/rent/cases?privacyEvidenceId=${evidenceId}&privacyCaseId=${caseId}`);
    expect(caseLink("challenge", challenge)).toBe(`/app/rent/cases?challengeCaseId=${caseId}`);
    expect(caseLink("privacy", privacy, true)).toBe(`/admin/rewards/privacy-cases?memberId=${memberId}&evidenceId=${evidenceId}&caseId=${caseId}`);
  });
});
