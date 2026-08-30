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
  applicant?: Awaited<ReturnType<CandidateBookingPageRepository["findApplicant"]>>;
} = {}): CandidateBookingPageRepository {
  return {
    findInterview: vi.fn(async () =>
      options.interview === undefined ? interview : options.interview,
    ),
    findApplicant: vi.fn(async () =>
      options.applicant === undefined
        ? { fullName: "Ada Lovelace", roleInterests: ["engineering"] }
        : options.applicant,
    ),
  };
}

describe("loadCandidateBookingPage", () => {
  it("rejects a malformed capability before touching the repository", async () => {
    const repo = repository();

    await expect(loadCandidateBookingPage("not-a-uuid", repo)).resolves.toBeNull();
    expect(repo.findInterview).not.toHaveBeenCalled();
    expect(repo.findApplicant).not.toHaveBeenCalled();
  });

  it("returns not found without looking up an applicant when the interview is absent", async () => {
    const repo = repository({ interview: null });

    await expect(loadCandidateBookingPage(interviewId, repo)).resolves.toBeNull();
    expect(repo.findInterview).toHaveBeenCalledWith(interviewId);
    expect(repo.findApplicant).not.toHaveBeenCalled();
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
    expect(repo.findApplicant).toHaveBeenCalledWith("applicant-1");
  });

  it("preserves a valid interview when its applicant record is unavailable", async () => {
    const repo = repository({ applicant: null });

    await expect(loadCandidateBookingPage(interviewId, repo)).resolves.toEqual({
      interview,
      applicant: null,
    });
  });
});
