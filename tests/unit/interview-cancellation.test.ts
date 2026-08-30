import { describe, expect, it, vi } from "vitest";

import {
  cancelInterviewForAdmin,
  type CancelInterviewDependencies,
  type InterviewCancellationSnapshot,
} from "@/modules/talent/interviews/application/cancel-interview";
import { cancelInterviewTransition } from "@/modules/talent/interviews/domain/outcome";

const actor = { userId: "admin-1", email: "admin@example.com" };

function dependencies(options: {
  interview?: InterviewCancellationSnapshot | null;
  cancelInterview?: CancelInterviewDependencies["repository"]["cancelInterview"];
  recordCancellation?: CancelInterviewDependencies["repository"]["recordCancellation"];
  notifyCancelled?: CancelInterviewDependencies["notifyCancelled"];
} = {}): CancelInterviewDependencies {
  return {
    repository: {
      findInterview: vi.fn(async () =>
        options.interview === undefined
          ? {
              applicantId: "applicant-1",
              outcome: "pending" as const,
              scheduledAt: "2026-09-03T10:30:00.000Z",
            }
          : options.interview,
      ),
      cancelInterview:
        options.cancelInterview ?? vi.fn(async () => undefined),
      recordCancellation:
        options.recordCancellation ?? vi.fn(async () => undefined),
    },
    notifyCancelled:
      options.notifyCancelled ?? vi.fn(async () => undefined),
    logError: vi.fn(),
  };
}

describe("interview cancellation policy", () => {
  it("always moves to cancelled and clears the booked time", () => {
    expect(cancelInterviewTransition()).toEqual({
      outcome: "cancelled",
      scheduledAt: null,
    });
  });
});

describe("cancelInterviewForAdmin", () => {
  it("returns the established not-found result without side effects", async () => {
    const deps = dependencies({ interview: null });

    await expect(
      cancelInterviewForAdmin(
        { interviewId: "missing", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "Interview not found." });
    expect(deps.repository.cancelInterview).not.toHaveBeenCalled();
    expect(deps.notifyCancelled).not.toHaveBeenCalled();
  });

  it("persists, audits, then notifies the candidate", async () => {
    const deps = dependencies({
      interview: {
        applicantId: "applicant-1",
        outcome: "passed",
        scheduledAt: "2026-09-03T10:30:00.000Z",
      },
    });

    await expect(
      cancelInterviewForAdmin(
        { interviewId: "interview-1", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.repository.cancelInterview).toHaveBeenCalledWith("interview-1");
    expect(deps.repository.recordCancellation).toHaveBeenCalledWith({
      interviewId: "interview-1",
      actor,
      before: {
        outcome: "passed",
        scheduledAt: "2026-09-03T10:30:00.000Z",
      },
      after: { outcome: "cancelled", scheduledAt: null },
    });
    expect(deps.notifyCancelled).toHaveBeenCalledWith("interview-1");

    const repository = deps.repository;
    expect(
      vi.mocked(repository.cancelInterview).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(repository.recordCancellation).mock.invocationCallOrder[0],
    );
    expect(
      vi.mocked(repository.recordCancellation).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(deps.notifyCancelled).mock.invocationCallOrder[0],
    );
  });

  it("retains the established notification behavior for repeated cancellation", async () => {
    const deps = dependencies({
      interview: {
        applicantId: "applicant-1",
        outcome: "cancelled",
        scheduledAt: null,
      },
    });

    await cancelInterviewForAdmin(
      { interviewId: "interview-1", actor },
      deps,
    );

    expect(deps.repository.cancelInterview).toHaveBeenCalledOnce();
    expect(deps.notifyCancelled).toHaveBeenCalledOnce();
  });

  it("keeps cancellation successful when notification fails", async () => {
    const emailError = new Error("email unavailable");
    const deps = dependencies({
      notifyCancelled: vi.fn(async () => {
        throw emailError;
      }),
    });

    await expect(
      cancelInterviewForAdmin(
        { interviewId: "interview-1", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.logError).toHaveBeenCalledWith(
      "cancelInterview: cancellation email failed (non-fatal):",
      emailError,
    );
  });

  it("returns persistence errors before audit or notification", async () => {
    const deps = dependencies({
      cancelInterview: vi.fn(async () => {
        throw new Error("update failed");
      }),
    });

    await expect(
      cancelInterviewForAdmin(
        { interviewId: "interview-1", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "update failed" });
    expect(deps.repository.recordCancellation).not.toHaveBeenCalled();
    expect(deps.notifyCancelled).not.toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalledWith(
      "cancelInterview error:",
      expect.any(Error),
    );
  });

  it("does not notify when audit persistence throws", async () => {
    const deps = dependencies({
      recordCancellation: vi.fn(async () => {
        throw new Error("audit unavailable");
      }),
    });

    await expect(
      cancelInterviewForAdmin(
        { interviewId: "interview-1", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "audit unavailable" });
    expect(deps.repository.cancelInterview).toHaveBeenCalledOnce();
    expect(deps.notifyCancelled).not.toHaveBeenCalled();
  });

  it("uses the generic product error for a non-Error failure", async () => {
    const deps = dependencies({
      cancelInterview: vi.fn(async () => {
        throw "unexpected";
      }),
    });

    await expect(
      cancelInterviewForAdmin(
        { interviewId: "interview-1", actor },
        deps,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "Could not cancel the interview.",
    });
  });
});
