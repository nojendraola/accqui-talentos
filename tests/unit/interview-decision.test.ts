import { describe, expect, it, vi } from "vitest";

import {
  INTERVIEW_DECISIONS,
  mapInterviewDecision,
} from "@/modules/talent/interviews/domain/decision";
import {
  recordInterviewDecision,
  type InterviewDecisionRepository,
  type RecordInterviewDecisionDependencies,
} from "@/modules/talent/interviews/application/record-interview-decision";

function dependencies(overrides: {
  repository?: Partial<InterviewDecisionRepository>;
  updateApplicantStatus?: RecordInterviewDecisionDependencies["updateApplicantStatus"];
  audit?: RecordInterviewDecisionDependencies["audit"];
} = {}): RecordInterviewDecisionDependencies {
  return {
    repository: {
      findApplicantId: vi.fn(
        async () => ({ ok: true, value: "applicant-1" }) as const,
      ),
      updateOutcome: vi.fn(
        async () => ({ ok: true, value: undefined }) as const,
      ),
      ...overrides.repository,
    },
    updateApplicantStatus:
      overrides.updateApplicantStatus ?? vi.fn(async () => undefined),
    audit: overrides.audit ?? vi.fn(async () => undefined),
  };
}

describe("interview decision mapping", () => {
  it.each([
    ["move_to_next_stage", "passed", "interview_complete"],
    ["offer", "passed", "offer"],
    ["waitlist", "failed", "waitlisted"],
    ["second_interview", "passed", "interview_complete"],
    ["keep_warm", "passed", "waitlisted"],
    ["not_selected", "failed", "rejected"],
    ["reject", "failed", "rejected"],
  ] as const)("maps %s to %s / %s", (decision, outcome, applicantStatus) => {
    expect(mapInterviewDecision(decision)).toEqual({ outcome, applicantStatus });
  });

  it("keeps the public decision set closed", () => {
    expect(INTERVIEW_DECISIONS).toHaveLength(7);
  });
});

describe("recordInterviewDecision", () => {
  const input = {
    interviewId: "interview-1",
    decision: "offer" as const,
    actor: { userId: "admin-1", email: "admin@example.com" },
  };

  it("stops when loading the interview fails", async () => {
    const deps = dependencies({
      repository: {
        findApplicantId: vi.fn(
          async () => ({ ok: false, error: "read failed" }) as const,
        ),
      },
    });

    await expect(recordInterviewDecision(input, deps)).resolves.toEqual({
      ok: false,
      reason: "INTERVIEW_LOAD_FAILED",
      error: "read failed",
    });
    expect(deps.repository.updateOutcome).not.toHaveBeenCalled();
    expect(deps.updateApplicantStatus).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("reports an absent interview without writing", async () => {
    const deps = dependencies({
      repository: {
        findApplicantId: vi.fn(
          async () => ({ ok: true, value: null }) as const,
        ),
      },
    });

    await expect(recordInterviewDecision(input, deps)).resolves.toEqual({
      ok: false,
      reason: "INTERVIEW_NOT_FOUND",
    });
    expect(deps.repository.updateOutcome).not.toHaveBeenCalled();
  });

  it("stops before applicant side effects when the outcome update fails", async () => {
    const deps = dependencies({
      repository: {
        updateOutcome: vi.fn(
          async () => ({ ok: false, error: "write failed" }) as const,
        ),
      },
    });

    await expect(recordInterviewDecision(input, deps)).resolves.toEqual({
      ok: false,
      reason: "OUTCOME_UPDATE_FAILED",
      error: "write failed",
    });
    expect(deps.updateApplicantStatus).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("preserves the existing partial success when applicant status fails", async () => {
    const error = new Error("status failed");
    const deps = dependencies({
      updateApplicantStatus: vi.fn(async () => {
        throw error;
      }),
    });

    await expect(recordInterviewDecision(input, deps)).resolves.toEqual({
      ok: false,
      reason: "APPLICANT_STATUS_UPDATE_FAILED",
      error,
      status: "offer",
    });
    expect(deps.repository.updateOutcome).toHaveBeenCalledWith(
      "interview-1",
      "passed",
    );
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("coordinates both state changes and the existing audit event", async () => {
    const deps = dependencies();

    await expect(recordInterviewDecision(input, deps)).resolves.toEqual({
      ok: true,
      status: "offer",
    });
    expect(deps.updateApplicantStatus).toHaveBeenCalledWith("applicant-1", "offer");
    expect(deps.audit).toHaveBeenCalledWith({
      action: "interview.decision_changed",
      entityType: "interview",
      entityId: "interview-1",
      actorId: "admin-1",
      actorEmail: "admin@example.com",
      interviewId: "interview-1",
      metadata: { decision: "offer", status: "offer", outcome: "passed" },
    });
  });
});
