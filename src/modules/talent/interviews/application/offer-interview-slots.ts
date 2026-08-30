import {
  normalizeOfferedSlots,
  type OfferedSlot,
} from "../domain/offered-slots";

export interface InterviewSlotActor {
  userId: string;
  email: string;
}

export interface InterviewSlotSnapshot {
  id: string;
  applicantId: string;
  offeredSlots: unknown;
  scheduledAt: string | null;
}

export interface InterviewSlotCandidate {
  email: string;
  fullName: string;
}

export interface InterviewSlotRepository {
  findInterview(interviewId: string): Promise<InterviewSlotSnapshot | null>;
  replaceOfferedSlots(interviewId: string, slots: OfferedSlot[]): Promise<void>;
  recordSlotOffer(input: {
    interviewId: string;
    actor: InterviewSlotActor;
    before: unknown[];
    after: OfferedSlot[];
  }): Promise<void>;
  findCandidate(applicantId: string): Promise<InterviewSlotCandidate | null>;
}

export interface OfferInterviewSlotsDependencies {
  repository: InterviewSlotRepository;
  buildBookingUrl(interviewId: string): string;
  sendInvite(input: {
    applicantId: string;
    email: string;
    fullName: string;
    bookingUrl: string;
  }): Promise<void>;
  logError(message: string, error: unknown): void;
}

export type OfferInterviewSlotsResult =
  | { ok: true; applicantId: string }
  | { ok: false; error: string };

/**
 * Replace the offered times for an interview on behalf of an authorised actor.
 * The first non-empty offer also sends the candidate their booking link when
 * the interview has not already been scheduled.
 */
export async function offerSlotsForInterview(
  input: {
    interviewId: string;
    slots: readonly OfferedSlot[];
    actor: InterviewSlotActor;
  },
  dependencies: OfferInterviewSlotsDependencies,
): Promise<OfferInterviewSlotsResult> {
  try {
    const current = await dependencies.repository.findInterview(input.interviewId);
    if (!current) return { ok: false, error: "Interview not found." };

    const normalization = normalizeOfferedSlots(input.slots);
    if (!normalization.ok) return normalization;

    const prior = Array.isArray(current.offeredSlots)
      ? current.offeredSlots
      : [];
    const isFirstOffer = prior.length === 0;

    await dependencies.repository.replaceOfferedSlots(
      input.interviewId,
      normalization.slots,
    );
    await dependencies.repository.recordSlotOffer({
      interviewId: input.interviewId,
      actor: input.actor,
      before: prior,
      after: normalization.slots,
    });

    if (
      isFirstOffer &&
      normalization.slots.length > 0 &&
      !current.scheduledAt
    ) {
      try {
        const candidate = await dependencies.repository.findCandidate(
          current.applicantId,
        );
        if (candidate?.email) {
          await dependencies.sendInvite({
            applicantId: current.applicantId,
            email: candidate.email,
            fullName: candidate.fullName,
            bookingUrl: dependencies.buildBookingUrl(input.interviewId),
          });
        }
      } catch (error) {
        dependencies.logError(
          "offerInterviewSlots: invite email failed (non-fatal):",
          error,
        );
      }
    }

    return { ok: true, applicantId: current.applicantId };
  } catch (error) {
    dependencies.logError("offerInterviewSlots error:", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not offer slots.",
    };
  }
}
