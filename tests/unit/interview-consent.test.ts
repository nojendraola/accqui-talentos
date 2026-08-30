import { describe, expect, it, vi } from "vitest";

import {
  recordCandidateInterviewConsent,
  type RecordInterviewConsentDependencies,
} from "@/modules/talent/interviews/application/record-interview-consent";
import {
  normalizeInterviewConsentChoices,
  type InterviewConsentChoices,
} from "@/modules/talent/interviews/domain/interview-consent";

const interviewId = "123e4567-e89b-12d3-a456-426614174000";
const fixedNow = new Date("2026-08-30T12:00:00.000Z");
const choices: InterviewConsentChoices = {
  recording: true,
  transcript: false,
  feedbackProcessing: true,
};

function dependencies(options: {
  exists?: boolean;
  interviewExists?: RecordInterviewConsentDependencies["repository"]["interviewExists"];
  saveConsent?: RecordInterviewConsentDependencies["repository"]["saveConsent"];
} = {}): RecordInterviewConsentDependencies {
  return {
    repository: {
      interviewExists:
        options.interviewExists ??
        vi.fn(async () => options.exists ?? true),
      saveConsent: options.saveConsent ?? vi.fn(async () => undefined),
    },
    now: vi.fn(() => fixedNow),
    logError: vi.fn(),
  };
}

describe("interview consent policy", () => {
  it("preserves boolean choices", () => {
    expect(normalizeInterviewConsentChoices(choices)).toEqual(choices);
  });

  it("defensively applies the established truthiness coercion at runtime", () => {
    const untrusted = {
      recording: "yes",
      transcript: 0,
      feedbackProcessing: null,
    } as unknown as InterviewConsentChoices;

    expect(normalizeInterviewConsentChoices(untrusted)).toEqual({
      recording: true,
      transcript: false,
      feedbackProcessing: false,
    });
  });
});

describe("recordCandidateInterviewConsent", () => {
  it("returns not found without generating a timestamp or writing", async () => {
    const deps = dependencies({ exists: false });

    await expect(
      recordCandidateInterviewConsent({ interviewId, choices }, deps),
    ).resolves.toEqual({ ok: false, error: "Interview not found." });
    expect(deps.now).not.toHaveBeenCalled();
    expect(deps.repository.saveConsent).not.toHaveBeenCalled();
  });

  it("saves normalized choices with one deterministic timestamp", async () => {
    const deps = dependencies();

    await expect(
      recordCandidateInterviewConsent({ interviewId, choices }, deps),
    ).resolves.toEqual({ ok: true });
    expect(deps.repository.saveConsent).toHaveBeenCalledWith({
      interviewId,
      choices,
      consentedAt: "2026-08-30T12:00:00.000Z",
    });
    expect(deps.now).toHaveBeenCalledOnce();
  });

  it("does not expose existence-query details through the public error", async () => {
    const failure = new Error("private read failure");
    const deps = dependencies({
      interviewExists: vi.fn(async () => {
        throw failure;
      }),
    });

    await expect(
      recordCandidateInterviewConsent({ interviewId, choices }, deps),
    ).resolves.toEqual({
      ok: false,
      error: "Couldn't save your preferences right now. Please try again.",
    });
    expect(deps.repository.saveConsent).not.toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalledWith(
      "recordInterviewConsent error:",
      failure,
    );
  });

  it("maps update failures to the same safe public error", async () => {
    const failure = new Error("private update failure");
    const deps = dependencies({
      saveConsent: vi.fn(async () => {
        throw failure;
      }),
    });

    await expect(
      recordCandidateInterviewConsent({ interviewId, choices }, deps),
    ).resolves.toEqual({
      ok: false,
      error: "Couldn't save your preferences right now. Please try again.",
    });
    expect(deps.logError).toHaveBeenCalledWith(
      "recordInterviewConsent error:",
      failure,
    );
  });

  it("uses the safe public error for non-Error failures", async () => {
    const deps = dependencies({
      saveConsent: vi.fn(async () => {
        throw "unexpected";
      }),
    });

    await expect(
      recordCandidateInterviewConsent({ interviewId, choices }, deps),
    ).resolves.toEqual({
      ok: false,
      error: "Couldn't save your preferences right now. Please try again.",
    });
  });
});
