import { canonicalInterviewCapabilityId } from "../domain/candidate-booking";

export interface CandidateCalendarInterviewSnapshot {
  scheduledAt: string | null;
  durationMinutes: number | null;
  meetingUrl: string | null;
}

export interface CandidateCalendarRepository {
  findInterview(
    interviewId: string,
  ): Promise<CandidateCalendarInterviewSnapshot | null>;
}

export type LoadCandidateInterviewCalendarResult =
  | { kind: "invalid-capability" }
  | { kind: "not-booked" }
  | {
      kind: "ready";
      interview: {
        scheduledAt: string;
        durationMinutes: number;
        meetingUrl: string | null;
      };
    };

/**
 * Authorize a public calendar request by capability and expose only the event
 * fields needed by the HTTP adapter.
 */
export async function loadCandidateInterviewCalendar(
  interviewId: string,
  repository: CandidateCalendarRepository,
): Promise<LoadCandidateInterviewCalendarResult> {
  const capability = canonicalInterviewCapabilityId(interviewId);
  if (!capability) {
    return { kind: "invalid-capability" };
  }

  const interview = await repository.findInterview(capability);
  if (!interview?.scheduledAt) return { kind: "not-booked" };

  return {
    kind: "ready",
    interview: {
      scheduledAt: interview.scheduledAt,
      durationMinutes: interview.durationMinutes ?? 30,
      meetingUrl: interview.meetingUrl,
    },
  };
}
