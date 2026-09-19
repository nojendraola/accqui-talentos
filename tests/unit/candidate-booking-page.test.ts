import { describe, expect, it, vi } from "vitest";

import {
  loadCandidateBookingPage,
  type CandidateBookingPageInterview,
  type CandidateBookingPageRepository,
} from "@/modules/talent/interviews/application/load-candidate-booking-page";

const interviewId = "123e4567-e89b-12d3-a456-426614174000";
const interview: CandidateBookingPageInterview = {
  scheduledAt: null,
  meetingUrl: null,
  durationMinutes: 30,
  applicantId: "applicant-1",
  offeredSlots: [{ start: "2026-09-01T09:00:00.000Z" }],
  recordingConsent: false,
  transcriptConsent: true,
  feedbackProcessingConsent: false,
};

function repository(options: {
  interview?: CandidateBookingPageInterview | null;
  applicant?: { fullName: string; roleInterests: string[] } | null;
} = {}): CandidateBookingPageRepository {
  return {
    findBookingPage: vi.fn(async () => {
      const selected = options.interview === undefined
        ? interview
        : options.interview;
      if (!selected) return null;
      return {
        interview: selected,
        applicant:
          options.applicant === undefined
            ? { fullName: "Ada Lovelace", roleInterests: ["engineering"] }
            : options.applicant,
      };
    }),
  };
}

describe("loadCandidateBookingPage", () => {
  it("rejects a malformed capability before touching the repository", async () => {
    const repo = repository();

    await expect(loadCandidateBookingPage("not-a-uuid", repo)).resolves.toBeNull();
    expect(repo.findBookingPage).not.toHaveBeenCalled();
  });

  it("returns not found when the interview capability has no row", async () => {
    const repo = repository({ interview: null });

    await expect(loadCandidateBookingPage(interviewId, repo)).resolves.toBeNull();
    expect(repo.findBookingPage).toHaveBeenCalledWith(interviewId);
  });

  it("loads the applicant identified by the minimal interview read model", async () => {
    const repo = repository();

    await expect(loadCandidateBookingPage(interviewId, repo)).resolves.toEqual({
      interview,
      applicant: {
        fullName: "Ada Lovelace",
        roleInterests: ["engineering"],
      },
    });
    expect(repo.findBookingPage).toHaveBeenCalledWith(interviewId);
  });

  it("preserves a valid interview when its applicant record is unavailable", async () => {
    const repo = repository({ applicant: null });

    await expect(loadCandidateBookingPage(interviewId, repo)).resolves.toEqual({
      interview,
      applicant: null,
    });
  });
});
