import { describe, expect, it, vi } from "vitest";

import {
  recordOutcomeForInterview,
  type InterviewOutcomeSnapshot,
  type RecordInterviewOutcomeDependencies,
} from "@/modules/talent/interviews/application/record-interview-outcome";
import {
  INTERVIEW_OUTCOMES,
  isDecisiveInterviewOutcome,
  isInterviewOutcome,
  normalizeInterviewOutcomeNotes,
} from "@/modules/talent/interviews/domain/outcome";

const actor = { userId: "admin-1", email: "admin@example.com" };

function dependencies(options: {
  interview?: InterviewOutcomeSnapshot | null;
  updateOutcome?: RecordInterviewOutcomeDependencies["repository"]["updateOutcome"];
  advanceApplicantStatus?: RecordInterviewOutcomeDependencies["advanceApplicantStatus"];
} = {}): RecordInterviewOutcomeDependencies {
  return {
    repository: {
      findInterview: vi.fn(async () =>
        options.interview === undefined
          ? {
              applicantId: "applicant-1",
              outcome: "pending" as const,
              notes: null,
            }
          : options.interview,
      ),
      updateOutcome: options.updateOutcome ?? vi.fn(async () => undefined),
      recordOutcomeUpdate: vi.fn(async () => undefined),
    },
    advanceApplicantStatus:
      options.advanceApplicantStatus ?? vi.fn(async () => undefined),
    logError: vi.fn(),
  };
}

describe("interview outcome policy", () => {
  it("keeps the full persisted outcome vocabulary in one closed set", () => {
    expect(INTERVIEW_OUTCOMES).toEqual([
      "pending",
      "passed",
      "failed",
      "no_show",
      "rescheduled",
      "cancelled",
    ]);
    for (const outcome of INTERVIEW_OUTCOMES) {
      expect(isInterviewOutcome(outcome)).toBe(true);
    }
    expect(isInterviewOutcome("hired")).toBe(false);
  });

  it("classifies only completed interview events as decisive", () => {
    expect(isDecisiveInterviewOutcome("passed")).toBe(true);
    expect(isDecisiveInterviewOutcome("failed")).toBe(true);
    expect(isDecisiveInterviewOutcome("no_show")).toBe(true);
    expect(isDecisiveInterviewOutcome("pending")).toBe(false);
    expect(isDecisiveInterviewOutcome("rescheduled")).toBe(false);
    expect(isDecisiveInterviewOutcome("cancelled")).toBe(false);
  });

  it("trims notes and stores blank notes as null", () => {
    expect(normalizeInterviewOutcomeNotes("  Strong ownership.  ")).toBe(
      "Strong ownership.",
    );
    expect(normalizeInterviewOutcomeNotes("   ")).toBeNull();
    expect(normalizeInterviewOutcomeNotes(null)).toBeNull();
  });
});

describe("recordOutcomeForInterview", () => {
  it("returns the established not-found result without writing", async () => {
    const deps = dependencies({ interview: null });

    await expect(
      recordOutcomeForInterview(
        { interviewId: "missing", outcome: "passed", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "Interview not found." });
    expect(deps.repository.updateOutcome).not.toHaveBeenCalled();
    expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
  });

  it("persists and audits normalized outcome details before status advancement", async () => {
    const deps = dependencies({
      interview: {
        applicantId: "applicant-1",
        outcome: "pending",
        notes: "Initial note",
      },
    });

    await expect(
      recordOutcomeForInterview(
        {
          interviewId: "interview-1",
          outcome: "passed",
          notes: "  Strong ownership.  ",
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.repository.updateOutcome).toHaveBeenCalledWith({
      interviewId: "interview-1",
      outcome: "passed",
      notes: "Strong ownership.",
    });
    expect(deps.repository.recordOutcomeUpdate).toHaveBeenCalledWith({
      interviewId: "interview-1",
      actor,
      before: { outcome: "pending", notes: "Initial note" },
      after: { outcome: "passed", notes: "Strong ownership." },
    });
    expect(
      vi.mocked(deps.repository.recordOutcomeUpdate).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(deps.advanceApplicantStatus).mock.invocationCallOrder[0],
    );
  });

  it.each(["passed", "failed", "no_show"] as const)(
    "advances applicant status for the decisive %s outcome",
    async (outcome) => {
      const deps = dependencies();

      await recordOutcomeForInterview(
        { interviewId: "interview-1", outcome, actor },
        deps,
      );

      expect(deps.advanceApplicantStatus).toHaveBeenCalledWith({
        applicantId: "applicant-1",
        actor,
      });
    },
  );

  it.each(["pending", "rescheduled", "cancelled"] as const)(
    "does not advance applicant status for the %s outcome",
    async (outcome) => {
      const deps = dependencies();

      await recordOutcomeForInterview(
        { interviewId: "interview-1", outcome, actor },
        deps,
      );

      expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
    },
  );

  it("returns persistence errors before audit or status effects", async () => {
    const deps = dependencies({
      updateOutcome: vi.fn(async () => {
        throw new Error("update failed");
      }),
    });

    await expect(
      recordOutcomeForInterview(
        { interviewId: "interview-1", outcome: "passed", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "update failed" });
    expect(deps.repository.recordOutcomeUpdate).not.toHaveBeenCalled();
    expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalledWith(
      "recordInterviewOutcome error:",
      expect.any(Error),
    );
  });

  it("preserves partial success when status advancement fails", async () => {
    const deps = dependencies({
      advanceApplicantStatus: vi.fn(async () => {
        throw new Error("status update failed");
      }),
    });

    await expect(
      recordOutcomeForInterview(
        { interviewId: "interview-1", outcome: "failed", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "status update failed" });
    expect(deps.repository.updateOutcome).toHaveBeenCalledOnce();
    expect(deps.repository.recordOutcomeUpdate).toHaveBeenCalledOnce();
  });

  it("uses the generic product error for a non-Error failure", async () => {
    const deps = dependencies({
      updateOutcome: vi.fn(async () => {
        throw "unexpected";
      }),
    });

    await expect(
      recordOutcomeForInterview(
        { interviewId: "interview-1", outcome: "passed", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "Could not save outcome." });
  });
});
