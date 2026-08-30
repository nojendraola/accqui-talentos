import { describe, expect, it, vi } from "vitest";

import {
  approveApplicantForInterview,
  type ApproveForInterviewDependencies,
  type InterviewApprovalApplicant,
} from "@/modules/talent/interviews/application/approve-for-interview";

const actor = { userId: "admin-1", email: "admin@example.com" };
const fixedNow = new Date("2026-08-30T12:00:00.000Z");

function dependencies(options: {
  applicant?: InterviewApprovalApplicant | null;
  existingInterviewId?: string | null;
  createInterview?: ApproveForInterviewDependencies["repository"]["createInterview"];
  sendInvite?: ApproveForInterviewDependencies["sendInvite"];
} = {}): ApproveForInterviewDependencies {
  return {
    repository: {
      findApplicant: vi.fn(async () =>
        options.applicant === undefined
          ? {
              id: "applicant-1",
              email: "candidate@example.com",
              fullName: "Ada Candidate",
            }
          : options.applicant,
      ),
      findLatestInterviewId: vi.fn(
        async () => options.existingInterviewId ?? null,
      ),
      createInterview:
        options.createInterview ?? vi.fn(async () => "interview-new"),
      recordApproval: vi.fn(async () => undefined),
    },
    advanceApplicantStatus: vi.fn(async () => undefined),
    buildBookingUrl: vi.fn(
      (interviewId) => `https://accqui.com/book/${interviewId}`,
    ),
    sendInvite: options.sendInvite ?? vi.fn(async () => undefined),
    now: vi.fn(() => fixedNow),
    logError: vi.fn(),
  };
}

describe("approveApplicantForInterview", () => {
  it("returns the established not-found result without side effects", async () => {
    const deps = dependencies({ applicant: null });

    await expect(
      approveApplicantForInterview({ applicantId: "missing", actor }, deps),
    ).resolves.toEqual({ ok: false, error: "Applicant not found." });
    expect(deps.repository.findLatestInterviewId).not.toHaveBeenCalled();
    expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
    expect(deps.sendInvite).not.toHaveBeenCalled();
  });

  it("reuses the latest interview and resends its booking link", async () => {
    const deps = dependencies({ existingInterviewId: "interview-existing" });

    await expect(
      approveApplicantForInterview({ applicantId: "applicant-1", actor }, deps),
    ).resolves.toEqual({ ok: true, interviewId: "interview-existing" });
    expect(deps.repository.createInterview).not.toHaveBeenCalled();
    expect(deps.repository.recordApproval).not.toHaveBeenCalled();
    expect(deps.advanceApplicantStatus).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      actor,
    });
    expect(deps.sendInvite).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      email: "candidate@example.com",
      fullName: "Ada Candidate",
      bookingUrl: "https://accqui.com/book/interview-existing",
    });
  });

  it("creates and audits a pending interview when none exists", async () => {
    const deps = dependencies();

    await expect(
      approveApplicantForInterview({ applicantId: "applicant-1", actor }, deps),
    ).resolves.toEqual({ ok: true, interviewId: "interview-new" });
    expect(deps.repository.createInterview).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      approvedBy: "admin-1",
      approvedAt: "2026-08-30T12:00:00.000Z",
    });
    expect(deps.repository.recordApproval).toHaveBeenCalledWith({
      interviewId: "interview-new",
      applicantId: "applicant-1",
      actor,
    });
  });

  it("keeps approval successful when invite email fails", async () => {
    const emailError = new Error("email unavailable");
    const deps = dependencies({
      sendInvite: vi.fn(async () => {
        throw emailError;
      }),
    });

    await expect(
      approveApplicantForInterview({ applicantId: "applicant-1", actor }, deps),
    ).resolves.toEqual({ ok: true, interviewId: "interview-new" });
    expect(deps.logError).toHaveBeenCalledWith(
      "approveForInterview: invite email failed:",
      emailError,
    );
  });

  it("returns a persistence error without advancing or emailing", async () => {
    const deps = dependencies({
      createInterview: vi.fn(async () => {
        throw new Error("insert failed");
      }),
    });

    await expect(
      approveApplicantForInterview({ applicantId: "applicant-1", actor }, deps),
    ).resolves.toEqual({ ok: false, error: "insert failed" });
    expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
    expect(deps.sendInvite).not.toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalledWith(
      "approveForInterview error:",
      expect.any(Error),
    );
  });

  it("uses the generic product error for a non-Error failure", async () => {
    const deps = dependencies({
      createInterview: vi.fn(async () => {
        throw "unexpected";
      }),
    });

    await expect(
      approveApplicantForInterview({ applicantId: "applicant-1", actor }, deps),
    ).resolves.toEqual({
      ok: false,
      error: "Could not approve for interview.",
    });
  });
});
