import {
  normalizeInterviewConsentChoices,
  type InterviewConsentChoices,
} from "../domain/interview-consent";

export interface InterviewConsentRepository {
  interviewExists(interviewId: string): Promise<boolean>;
  saveConsent(input: {
    interviewId: string;
    choices: InterviewConsentChoices;
    consentedAt: string;
  }): Promise<void>;
}

export interface RecordInterviewConsentDependencies {
  repository: InterviewConsentRepository;
  now(): Date;
  logError(message: string, error: unknown): void;
}

export type RecordInterviewConsentResult =
  | { ok: true }
  | { ok: false; error: string };

/** Save consent for a visitor holding a validated interview capability. */
export async function recordCandidateInterviewConsent(
  input: { interviewId: string; choices: InterviewConsentChoices },
  dependencies: RecordInterviewConsentDependencies,
): Promise<RecordInterviewConsentResult> {
  try {
    const choices = normalizeInterviewConsentChoices(input.choices);
    const exists = await dependencies.repository.interviewExists(input.interviewId);
    if (!exists) return { ok: false, error: "Interview not found." };

    await dependencies.repository.saveConsent({
      interviewId: input.interviewId,
      choices,
      consentedAt: dependencies.now().toISOString(),
    });
    return { ok: true };
  } catch (error) {
    dependencies.logError("recordInterviewConsent error:", error);
    return {
      ok: false,
      error: "Couldn't save your preferences right now. Please try again.",
    };
  }
}
