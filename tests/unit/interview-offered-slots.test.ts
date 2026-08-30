import { describe, expect, it, vi } from "vitest";

import {
  offerSlotsForInterview,
  type InterviewSlotSnapshot,
  type OfferInterviewSlotsDependencies,
} from "@/modules/talent/interviews/application/offer-interview-slots";
import {
  normalizeOfferedSlots,
  type OfferedSlot,
} from "@/modules/talent/interviews/domain/offered-slots";

const actor = { userId: "admin-1", email: "admin@example.com" };
const slots: OfferedSlot[] = [
  { start: "2026-09-03T10:00:00.000Z", durationMinutes: 30 },
];

function dependencies(options: {
  interview?: InterviewSlotSnapshot | null;
  replaceOfferedSlots?: OfferInterviewSlotsDependencies["repository"]["replaceOfferedSlots"];
  findCandidate?: OfferInterviewSlotsDependencies["repository"]["findCandidate"];
  sendInvite?: OfferInterviewSlotsDependencies["sendInvite"];
} = {}): OfferInterviewSlotsDependencies {
  return {
    repository: {
      findInterview: vi.fn(async () =>
        options.interview === undefined
          ? {
              id: "interview-1",
              applicantId: "applicant-1",
              offeredSlots: null,
              scheduledAt: null,
            }
          : options.interview,
      ),
      replaceOfferedSlots:
        options.replaceOfferedSlots ?? vi.fn(async () => undefined),
      recordSlotOffer: vi.fn(async () => undefined),
      findCandidate:
        options.findCandidate ??
        vi.fn(async () => ({
          email: "candidate@example.com",
          fullName: "Ada Candidate",
        })),
    },
    buildBookingUrl: vi.fn(
      (interviewId) => `https://accqui.com/book/${interviewId}`,
    ),
    sendInvite: options.sendInvite ?? vi.fn(async () => undefined),
    logError: vi.fn(),
  };
}

describe("normalizeOfferedSlots", () => {
  it("rejects the entire set when one start time is invalid", () => {
    expect(
      normalizeOfferedSlots([
        ...slots,
        { start: "not-a-date", durationMinutes: 30 },
      ]),
    ).toEqual({
      ok: false,
      error: "One of the slots has an invalid date and time.",
    });
  });

  it("normalizes dates and durations, keeps the last duplicate, and sorts", () => {
    expect(
      normalizeOfferedSlots([
        { start: "2026-09-04T11:00:00+01:00", durationMinutes: -2 },
        { start: " 2026-09-03T11:00:00+01:00 ", durationMinutes: 44.6 },
        { start: "2026-09-03T10:00:00.000Z", durationMinutes: 60 },
      ]),
    ).toEqual({
      ok: true,
      slots: [
        { start: "2026-09-03T10:00:00.000Z", durationMinutes: 60 },
        { start: "2026-09-04T10:00:00.000Z", durationMinutes: 30 },
      ],
    });
  });
});

describe("offerSlotsForInterview", () => {
  it("returns not found before validating or writing slots", async () => {
    const deps = dependencies({ interview: null });

    await expect(
      offerSlotsForInterview(
        {
          interviewId: "missing",
          slots: [{ start: "bad", durationMinutes: 30 }],
          actor,
        },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "Interview not found." });
    expect(deps.repository.replaceOfferedSlots).not.toHaveBeenCalled();
  });

  it("persists, audits, and emails the first non-empty unscheduled offer", async () => {
    const deps = dependencies();

    await expect(
      offerSlotsForInterview(
        { interviewId: "interview-1", slots, actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.repository.replaceOfferedSlots).toHaveBeenCalledWith(
      "interview-1",
      slots,
    );
    expect(deps.repository.recordSlotOffer).toHaveBeenCalledWith({
      interviewId: "interview-1",
      actor,
      before: [],
      after: slots,
    });
    expect(deps.sendInvite).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      email: "candidate@example.com",
      fullName: "Ada Candidate",
      bookingUrl: "https://accqui.com/book/interview-1",
    });
  });

  it("does not auto-email when editing previously offered slots", async () => {
    const deps = dependencies({
      interview: {
        id: "interview-1",
        applicantId: "applicant-1",
        offeredSlots: [{ start: "2026-09-01T10:00:00.000Z" }],
        scheduledAt: null,
      },
    });

    await offerSlotsForInterview(
      { interviewId: "interview-1", slots, actor },
      deps,
    );

    expect(deps.repository.findCandidate).not.toHaveBeenCalled();
    expect(deps.sendInvite).not.toHaveBeenCalled();
  });

  it("does not auto-email empty offers or already scheduled interviews", async () => {
    const emptyDeps = dependencies();
    const scheduledDeps = dependencies({
      interview: {
        id: "interview-1",
        applicantId: "applicant-1",
        offeredSlots: null,
        scheduledAt: "2026-09-03T10:00:00.000Z",
      },
    });

    await offerSlotsForInterview(
      { interviewId: "interview-1", slots: [], actor },
      emptyDeps,
    );
    await offerSlotsForInterview(
      { interviewId: "interview-1", slots, actor },
      scheduledDeps,
    );

    expect(emptyDeps.sendInvite).not.toHaveBeenCalled();
    expect(scheduledDeps.sendInvite).not.toHaveBeenCalled();
  });

  it("keeps the saved offer successful when invite email fails", async () => {
    const emailError = new Error("email unavailable");
    const deps = dependencies({
      sendInvite: vi.fn(async () => {
        throw emailError;
      }),
    });

    await expect(
      offerSlotsForInterview(
        { interviewId: "interview-1", slots, actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, applicantId: "applicant-1" });
    expect(deps.logError).toHaveBeenCalledWith(
      "offerInterviewSlots: invite email failed (non-fatal):",
      emailError,
    );
  });

  it("returns persistence errors without auditing or emailing", async () => {
    const deps = dependencies({
      replaceOfferedSlots: vi.fn(async () => {
        throw new Error("update failed");
      }),
    });

    await expect(
      offerSlotsForInterview(
        { interviewId: "interview-1", slots, actor },
        deps,
      ),
    ).resolves.toEqual({ ok: false, error: "update failed" });
    expect(deps.repository.recordSlotOffer).not.toHaveBeenCalled();
    expect(deps.sendInvite).not.toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalledWith(
      "offerInterviewSlots error:",
      expect.any(Error),
    );
  });
});
