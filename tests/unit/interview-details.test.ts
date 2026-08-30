import { describe, expect, it, vi } from "vitest";

import {
  recordDetailsForInterview,
  type InterviewDetailsSnapshot,
  type RecordInterviewDetailsDependencies,
} from "@/modules/talent/interviews/application/record-interview-details";
import {
  normalizeInterviewDetails,
  shouldNotifyInterviewConfirmation,
} from "@/modules/talent/interviews/domain/interview-details";

const actor = { userId: "admin-1", email: "admin@example.com" };

function dependencies(options: {
  interview?: InterviewDetailsSnapshot | null;
  updateDetails?: RecordInterviewDetailsDependencies["repository"]["updateDetails"];
  advanceApplicantStatus?: RecordInterviewDetailsDependencies["advanceApplicantStatus"];
  notifyConfirmed?: RecordInterviewDetailsDependencies["notifyConfirmed"];
} = {}): RecordInterviewDetailsDependencies {
  return {
    repository: {
      findInterview: vi.fn(async () =>
        options.interview === undefined
          ? {
              applicantId: "applicant-1",
              scheduledAt: null,
              meetingUrl: null,
            }
          : options.interview,
      ),
      updateDetails: options.updateDetails ?? vi.fn(async () => undefined),
      recordDetailsUpdate: vi.fn(async () => undefined),
    },
    advanceApplicantStatus:
      options.advanceApplicantStatus ?? vi.fn(async () => undefined),
    notifyConfirmed:
      options.notifyConfirmed ?? vi.fn(async () => undefined),
    logError: vi.fn(),
  };
}

describe("interview details policy", () => {
  it("normalizes an explicit time zone and trims the meeting link", () => {
    expect(
      normalizeInterviewDetails({
        scheduledAt: " 2026-09-03T11:30:00+01:00 ",
        meetingUrl: " https://meet.example/interview ",
      }),
    ).toEqual({
      ok: true,
      details: {
        scheduledAt: "2026-09-03T10:30:00.000Z",
        meetingUrl: "https://meet.example/interview",
      },
    });
  });

  it("turns blank values into null and rejects invalid times", () => {
    expect(
      normalizeInterviewDetails({ scheduledAt: " ", meetingUrl: "  " }),
    ).toEqual({
      ok: true,
      details: { scheduledAt: null, meetingUrl: null },
    });
    expect(normalizeInterviewDetails({ scheduledAt: "tomorrowish" })).toEqual({
      ok: false,
      error: "That date and time doesn't look right.",
    });
  });

  it("notifies only when a real booked time has a changed time or link", () => {
    const booked = {
      scheduledAt: "2026-09-03T10:30:00.000Z",
      meetingUrl: null,
    };

    expect(
      shouldNotifyInterviewConfirmation(
        { scheduledAt: null, meetingUrl: null },
        booked,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInterviewConfirmation(booked, {
        ...booked,
        meetingUrl: "https://meet.example/interview",
      }),
    ).toBe(true);
    expect(shouldNotifyInterviewConfirmation(booked, booked)).toBe(false);
    expect(
      shouldNotifyInterviewConfirmation(booked, {
        scheduledAt: null,
        meetingUrl: null,
      }),
    ).toBe(false);
  });
});

describe("recordDetailsForInterview", () => {
  it("returns not found before validating or writing details", async () => {
    const deps = dependencies({ interview: null });

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "missing",
          details: { scheduledAt: "bad" },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "Interview not found." });
    expect(deps.repository.updateDetails).not.toHaveBeenCalled();
  });

  it("rejects invalid details without persistence side effects", async () => {
    const deps = dependencies();

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "interview-1",
          details: { scheduledAt: "bad" },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "That date and time doesn't look right.",
    });
    expect(deps.repository.updateDetails).not.toHaveBeenCalled();
  });

  it("persists, audits, advances, and emails a first booking", async () => {
    const deps = dependencies();
    const normalized = {
      scheduledAt: "2026-09-03T10:30:00.000Z",
      meetingUrl: "https://meet.example/interview",
    };

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "interview-1",
          details: {
            scheduledAt: "2026-09-03T11:30:00+01:00",
            meetingUrl: " https://meet.example/interview ",
          },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.repository.updateDetails).toHaveBeenCalledWith(
      "interview-1",
      normalized,
    );
    expect(deps.repository.recordDetailsUpdate).toHaveBeenCalledWith({
      interviewId: "interview-1",
      actor,
      before: { scheduledAt: null, meetingUrl: null },
      after: normalized,
    });
    expect(deps.advanceApplicantStatus).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      actor,
    });
    expect(deps.notifyConfirmed).toHaveBeenCalledWith({
      interviewId: "interview-1",
      updated: false,
    });
  });

  it("marks a changed existing booking email as an update", async () => {
    const deps = dependencies({
      interview: {
        applicantId: "applicant-1",
        scheduledAt: "2026-09-03T10:30:00.000Z",
        meetingUrl: null,
      },
    });

    await recordDetailsForInterview(
      {
        interviewId: "interview-1",
        details: {
          scheduledAt: "2026-09-03T10:30:00.000Z",
          meetingUrl: "https://meet.example/interview",
        },
        actor,
      },
      deps,
    );

    expect(deps.notifyConfirmed).toHaveBeenCalledWith({
      interviewId: "interview-1",
      updated: true,
    });
  });

  it("does not email unchanged details but still checks forward status", async () => {
    const current = {
      applicantId: "applicant-1",
      scheduledAt: "2026-09-03T10:30:00.000Z",
      meetingUrl: "https://meet.example/interview",
    };
    const deps = dependencies({ interview: current });

    await recordDetailsForInterview(
      { interviewId: "interview-1", details: current, actor },
      deps,
    );

    expect(deps.advanceApplicantStatus).toHaveBeenCalledOnce();
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
  });

  it("clears details without advancing status or emailing", async () => {
    const deps = dependencies({
      interview: {
        applicantId: "applicant-1",
        scheduledAt: "2026-09-03T10:30:00.000Z",
        meetingUrl: "https://meet.example/interview",
      },
    });

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "interview-1",
          details: { scheduledAt: "", meetingUrl: " " },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
  });

  it("keeps the saved booking successful when confirmation email fails", async () => {
    const emailError = new Error("email unavailable");
    const deps = dependencies({
      notifyConfirmed: vi.fn(async () => {
        throw emailError;
      }),
    });

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "interview-1",
          details: { scheduledAt: "2026-09-03T10:30:00.000Z" },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.logError).toHaveBeenCalledWith(
      "recordInterviewDetails: email failed (non-fatal):",
      emailError,
    );
  });

  it("returns primary persistence failures before audit, status, or email", async () => {
    const deps = dependencies({
      updateDetails: vi.fn(async () => {
        throw new Error("update failed");
      }),
    });

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "interview-1",
          details: { scheduledAt: "2026-09-03T10:30:00.000Z" },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "update failed" });
    expect(deps.repository.recordDetailsUpdate).not.toHaveBeenCalled();
    expect(deps.advanceApplicantStatus).not.toHaveBeenCalled();
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
  });

  it("surfaces status update failure after the booking write", async () => {
    const deps = dependencies({
      advanceApplicantStatus: vi.fn(async () => {
        throw new Error("status update failed");
      }),
    });

    await expect(
      recordDetailsForInterview(
        {
          interviewId: "interview-1",
          details: { scheduledAt: "2026-09-03T10:30:00.000Z" },
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "status update failed" });
    expect(deps.repository.updateDetails).toHaveBeenCalledOnce();
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
  });
});
