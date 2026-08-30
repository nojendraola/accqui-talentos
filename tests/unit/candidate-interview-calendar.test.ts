import { describe, expect, it, vi } from "vitest";

import {
  loadCandidateInterviewCalendar,
  type CandidateCalendarInterviewSnapshot,
  type CandidateCalendarRepository,
} from "@/modules/talent/interviews/application/load-candidate-interview-calendar";

const interviewId = "123e4567-e89b-12d3-a456-426614174000";

function repository(
  interview: CandidateCalendarInterviewSnapshot | null,
): CandidateCalendarRepository {
  return {
    findInterview: vi.fn(async () => interview),
  };
}

describe("loadCandidateInterviewCalendar", () => {
  it("rejects a malformed capability without touching privileged storage", async () => {
    const repo = repository(null);

    await expect(
      loadCandidateInterviewCalendar("not-a-uuid", repo),
    ).resolves.toEqual({ kind: "invalid-capability" });
    expect(repo.findInterview).not.toHaveBeenCalled();
  });

  it("reports an unknown interview as not booked", async () => {
    const repo = repository(null);

    await expect(
      loadCandidateInterviewCalendar(interviewId, repo),
    ).resolves.toEqual({ kind: "not-booked" });
    expect(repo.findInterview).toHaveBeenCalledWith(interviewId);
  });

  it("reports an interview without a scheduled time as not booked", async () => {
    const repo = repository({
      scheduledAt: null,
      durationMinutes: 45,
      meetingUrl: "https://meet.example/interview",
    });

    await expect(
      loadCandidateInterviewCalendar(interviewId, repo),
    ).resolves.toEqual({ kind: "not-booked" });
  });

  it("returns the minimal event data for a booked interview", async () => {
    const repo = repository({
      scheduledAt: "2026-09-01T09:00:00.000Z",
      durationMinutes: 45,
      meetingUrl: "https://meet.example/interview",
    });

    await expect(
      loadCandidateInterviewCalendar(interviewId, repo),
    ).resolves.toEqual({
      kind: "ready",
      interview: {
        scheduledAt: "2026-09-01T09:00:00.000Z",
        durationMinutes: 45,
        meetingUrl: "https://meet.example/interview",
      },
    });
  });

  it("preserves the established 30-minute fallback", async () => {
    const repo = repository({
      scheduledAt: "2026-09-01T09:00:00.000Z",
      durationMinutes: null,
      meetingUrl: null,
    });

    await expect(
      loadCandidateInterviewCalendar(interviewId, repo),
    ).resolves.toEqual({
      kind: "ready",
      interview: {
        scheduledAt: "2026-09-01T09:00:00.000Z",
        durationMinutes: 30,
        meetingUrl: null,
      },
    });
  });
});
