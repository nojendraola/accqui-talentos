export interface InterviewConsentChoices {
  recording: boolean;
  transcript: boolean;
  feedbackProcessing: boolean;
}

/** Defensively coerce values crossing the public Server Action boundary. */
export function normalizeInterviewConsentChoices(
  choices: InterviewConsentChoices,
): InterviewConsentChoices {
  return {
    recording: Boolean(choices.recording),
    transcript: Boolean(choices.transcript),
    feedbackProcessing: Boolean(choices.feedbackProcessing),
  };
}
