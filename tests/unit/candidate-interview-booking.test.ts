import { describe, expect, it, vi } from "vitest";

import {
  selectCandidateInterviewSlot,
  type CandidateBookingSnapshot,
  type SelectInterviewSlotDependencies,
} from "@/modules/talent/interviews/application/select-interview-slot";
import {
  isInterviewCapabilityId,
  matchOfferedInterviewSlot,
} from "@/modules/talent/interviews/domain/candidate-booking";
import type { ApplicationStatus } from "@/modules/talent/applications/domain/application-status";

const interviewId = "123e4567-e89b-12d3-a456-426614174000";
const offeredSlots = [
  { start: "2026-09-03T10:30:00.000Z", durationMinutes: 44.6 },
];

function dependencies(options: {
  interview?: CandidateBookingSnapshot | null;
  applicantStatus?: ApplicationStatus | null;
  bookAvailableSlot?: SelectInterviewSlotDependencies["repository"]["bookAvailableSlot"];
  updateApplicantStatus?: SelectInterviewSlotDependencies["repository"]["updateApplicantStatus"];
  notifyConfirmed?: SelectInterviewSlotDependencies["notifyConfirmed"];
} = {}): SelectInterviewSlotDependencies {
  return {
    repository: {
      findInterview: vi.fn(async () =>
        options.interview === undefined
          ? {
              applicantId: "applicant-1",
              offeredSlots,
              scheduledAt: null,
            }
          : options.interview,
      ),
      bookAvailableSlot:
        options.bookAvailableSlot ?? vi.fn(async () => undefined),
      findApplicantStatus: vi.fn(
        async () =>
          options.applicantStatus === undefined
            ? "interview_invited"
            : options.applicantStatus,
      ),
      updateApplicantStatus:
        options.updateApplicantStatus ?? vi.fn(async () => undefined),
      recordApplicantStatusUpdate: vi.fn(async () => undefined),
    },
    notifyConfirmed:
      options.notifyConfirmed ?? vi.fn(async () => undefined),
    logError: vi.fn(),
  };
}

describe("candidate booking policy", () => {
  it("accepts only the established UUID-shaped interview capability", () => {
    expect(isInterviewCapabilityId(interviewId)).toBe(true);
    expect(isInterviewCapabilityId(interviewId.toUpperCase())).toBe(true);
    expect(isInterviewCapabilityId("not-an-interview-id")).toBe(false);
    expect(isInterviewCapabilityId(`${interviewId}/extra`)).toBe(false);
  });

  it("matches equivalent ISO offsets by instant and normalizes duration", () => {
    expect(
      matchOfferedInterviewSlot(
        offeredSlots,
        "2026-09-03T11:30:00+01:00",
      ),
    ).toEqual({
      ok: true,
      slot: {
        start: "2026-09-03T10:30:00.000Z",
        durationMinutes: 45,
      },
    });
  });

  it("uses the established duration fallback for invalid stored values", () => {
    expect(
      matchOfferedInterviewSlot(
        [{ start: "2026-09-03T10:30:00.000Z", durationMinutes: "60" }],
        "2026-09-03T10:30:00.000Z",
      ),
    ).toEqual({
      ok: true,
      slot: {
        start: "2026-09-03T10:30:00.000Z",
        durationMinutes: 30,
      },
    });
  });

  it("rejects invalid or no-longer-offered requests with the public message", () => {
    const error = {
      ok: false,
      error: "That time is no longer available. Please pick another.",
    };
    expect(matchOfferedInterviewSlot(offeredSlots, "not-a-date")).toEqual(error);
    expect(
      matchOfferedInterviewSlot(offeredSlots, "2026-09-04T10:30:00.000Z"),
    ).toEqual(error);
    expect(
      matchOfferedInterviewSlot(null, "2026-09-03T10:30:00.000Z"),
    ).toEqual(error);
  });
});

describe("selectCandidateInterviewSlot", () => {
  it("returns not found without booking side effects", async () => {
    const deps = dependencies({ interview: null });

    await expect(
      selectCandidateInterviewSlot(
        { interviewId, slotStartIso: offeredSlots[0].start },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "Interview not found." });
    expect(deps.repository.bookAvailableSlot).not.toHaveBeenCalled();
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
  });

  it("keeps an existing booking idempotent without revalidation side effects", async () => {
    const deps = dependencies({
      interview: {
        applicantId: "applicant-1",
        offeredSlots,
        scheduledAt: "2026-09-03T10:30:00.000Z",
      },
    });

    await expect(
      selectCandidateInterviewSlot(
        { interviewId, slotStartIso: "bad" },
        deps,
      ),
    ).resolves.toEqual({ ok: true, changed: false });
    expect(deps.repository.bookAvailableSlot).not.toHaveBeenCalled();
    expect(deps.repository.findApplicantStatus).not.toHaveBeenCalled();
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
  });

  it("rejects an unavailable slot before any write", async () => {
    const deps = dependencies();

    await expect(
      selectCandidateInterviewSlot(
        { interviewId, slotStartIso: "2026-09-04T10:30:00.000Z" },
        deps,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "That time is no longer available. Please pick another.",
    });
    expect(deps.repository.bookAvailableSlot).not.toHaveBeenCalled();
  });

  it("books, advances status, audits the candidate actor, then confirms", async () => {
    const deps = dependencies();

    await expect(
      selectCandidateInterviewSlot(
        {
          interviewId,
          slotStartIso: "2026-09-03T11:30:00+01:00",
        },
        deps,
      ),
    ).resolves.toEqual({
      ok: true,
      changed: true,
      applicantId: "applicant-1",
    });
    expect(deps.repository.bookAvailableSlot).toHaveBeenCalledWith(
      interviewId,
      {
        start: "2026-09-03T10:30:00.000Z",
        durationMinutes: 45,
      },
    );
    expect(deps.repository.updateApplicantStatus).toHaveBeenCalledWith(
      "applicant-1",
      "interview_booked",
    );
    expect(deps.repository.recordApplicantStatusUpdate).toHaveBeenCalledWith({
      interviewId,
      applicantId: "applicant-1",
      before: "interview_invited",
      after: "interview_booked",
    });
    expect(deps.notifyConfirmed).toHaveBeenCalledWith(interviewId);
    expect(
      vi.mocked(deps.repository.recordApplicantStatusUpdate).mock
        .invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(deps.notifyConfirmed).mock.invocationCallOrder[0],
    );
  });

  it.each(["interview_booked", "offer", "waitlisted", "rejected", "withdrawn"] as const)(
    "does not move the applicant backward or resurrect %s",
    async (applicantStatus) => {
      const deps = dependencies({ applicantStatus });

      await selectCandidateInterviewSlot(
        { interviewId, slotStartIso: offeredSlots[0].start },
        deps,
      );

      expect(deps.repository.updateApplicantStatus).not.toHaveBeenCalled();
      expect(deps.repository.recordApplicantStatusUpdate).not.toHaveBeenCalled();
      expect(deps.notifyConfirmed).toHaveBeenCalledWith(interviewId);
    },
  );

  it("continues when the best-effort applicant status lookup finds nothing", async () => {
    const deps = dependencies({ applicantStatus: null });

    await expect(
      selectCandidateInterviewSlot(
        { interviewId, slotStartIso: offeredSlots[0].start },
        deps,
      ),
    ).resolves.toMatchObject({ ok: true, changed: true });
    expect(deps.repository.updateApplicantStatus).not.toHaveBeenCalled();
    expect(deps.notifyConfirmed).toHaveBeenCalledWith(interviewId);
  });

  it("keeps the booking successful when confirmation email fails", async () => {
    const emailError = new Error("email unavailable");
    const deps = dependencies({
      notifyConfirmed: vi.fn(async () => {
        throw emailError;
      }),
    });

    await expect(
      selectCandidateInterviewSlot(
        { interviewId, slotStartIso: offeredSlots[0].start },
        deps,
      ),
    ).resolves.toMatchObject({ ok: true, changed: true });
    expect(deps.logError).toHaveBeenCalledWith(
      "selectInterviewSlot: confirmation email failed (non-fatal):",
      emailError,
    );
  });

  it("maps persistence failures to the established safe public error", async () => {
    const failure = new Error("database details must stay private");
    const deps = dependencies({
      bookAvailableSlot: vi.fn(async () => {
        throw failure;
      }),
    });

    await expect(
      selectCandidateInterviewSlot(
        { interviewId, slotStartIso: offeredSlots[0].start },
        deps,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "Couldn't book that time right now. Please try again.",
    });
    expect(deps.notifyConfirmed).not.toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalledWith(
      "selectInterviewSlot error:",
      failure,
    );
  });
});
