import { describe, expect, it, vi } from "vitest";

import {
  APPLICATION_STATUSES,
  decisionEmailKindForStatus,
  isApplicationStatus,
  notificationForStatus,
  sendsForwardStatusEmail,
  shouldAutoAdvanceApplicationStatus,
} from "@/modules/talent/applications/domain/application-status";
import { advanceApplicantStatus } from "@/modules/talent/applications/application/advance-applicant-status";
import {
  updateApplicantStatusForAdmin,
  type ApplicantStatusRepository,
  type ApplicantStatusSnapshot,
  type UpdateApplicantStatusDependencies,
} from "@/modules/talent/applications/application/update-applicant-status";

const actor = { userId: "admin-1", email: "admin@example.com" };

function dependencies(options: {
  applicant?: ApplicantStatusSnapshot | null;
  profileId?: string | null;
  updateStatus?: ApplicantStatusRepository["updateStatus"];
  sendDecisionEmail?: UpdateApplicantStatusDependencies["sendDecisionEmail"];
  sendStatusEmail?: UpdateApplicantStatusDependencies["sendStatusEmail"];
  inviteForInterview?: UpdateApplicantStatusDependencies["inviteForInterview"];
} = {}): UpdateApplicantStatusDependencies {
  const applicant =
    options.applicant === undefined
      ? {
          status: "manual_review" as const,
          email: "Candidate@Example.com",
          fullName: "Ada Candidate",
        }
      : options.applicant;

  return {
    repository: {
      findApplicant: vi.fn(async () => applicant),
      updateStatus:
        options.updateStatus ?? vi.fn(async () => undefined),
      recordStatusUpdate: vi.fn(async () => undefined),
      findPortalProfileId: vi.fn(async () => options.profileId ?? null),
    },
    notify: vi.fn(async () => undefined),
    sendDecisionEmail:
      options.sendDecisionEmail ?? vi.fn(async () => "sent" as const),
    sendStatusEmail:
      options.sendStatusEmail ?? vi.fn(async () => "sent" as const),
    inviteForInterview: options.inviteForInterview,
    audit: vi.fn(async () => undefined),
    logError: vi.fn(),
  };
}

describe("application status policy", () => {
  it("keeps the full persisted status vocabulary in one closed set", () => {
    expect(APPLICATION_STATUSES).toHaveLength(13);
    for (const status of APPLICATION_STATUSES) {
      expect(isApplicationStatus(status)).toBe(true);
    }
    expect(isApplicationStatus("hired")).toBe(false);
  });

  it("selects only the two human-decision email templates", () => {
    expect(decisionEmailKindForStatus("rejected")).toBe("not_selected");
    expect(decisionEmailKindForStatus("waitlisted")).toBe("waitlisted");
    expect(decisionEmailKindForStatus("offer")).toBeNull();
  });

  it("keeps milestone emails and portal notification copy distinct", () => {
    expect(sendsForwardStatusEmail("shortlisted")).toBe(true);
    expect(sendsForwardStatusEmail("offer")).toBe(true);
    expect(sendsForwardStatusEmail("accepted")).toBe(true);
    expect(sendsForwardStatusEmail("interview_invited")).toBe(false);
    expect(notificationForStatus("offer")).toBe("There's an offer waiting for you.");
    expect(notificationForStatus("manual_review")).toBeNull();
  });

  it("allows only genuine forward automatic transitions", () => {
    expect(
      shouldAutoAdvanceApplicationStatus("shortlisted", "interview_invited"),
    ).toBe(true);
    expect(shouldAutoAdvanceApplicationStatus("offer", "interview_complete")).toBe(
      false,
    );
    expect(shouldAutoAdvanceApplicationStatus("rejected", "offer")).toBe(false);
    expect(shouldAutoAdvanceApplicationStatus("waitlisted", "accepted")).toBe(false);
    expect(shouldAutoAdvanceApplicationStatus("withdrawn", "accepted")).toBe(false);
  });
});

describe("advanceApplicantStatus", () => {
  it("persists and audits an allowed automatic transition with its reason", async () => {
    const deps = dependencies();

    await expect(
      advanceApplicantStatus(
        {
          applicantId: "applicant-1",
          target: "interview_invited",
          reason: "interview.approve",
          actor,
        },
        deps.repository,
      ),
    ).resolves.toBe("interview_invited");
    expect(deps.repository.updateStatus).toHaveBeenCalledWith(
      "applicant-1",
      "interview_invited",
    );
    expect(deps.repository.recordStatusUpdate).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      actor,
      before: "manual_review",
      after: "interview_invited",
      reason: "interview.approve",
    });
  });

  it("does not mutate a terminal status", async () => {
    const deps = dependencies({
      applicant: {
        status: "rejected",
        email: "candidate@example.com",
        fullName: "Ada Candidate",
      },
    });

    await expect(
      advanceApplicantStatus(
        {
          applicantId: "applicant-1",
          target: "interview_invited",
          reason: "interview.approve",
          actor,
        },
        deps.repository,
      ),
    ).resolves.toBe("rejected");
    expect(deps.repository.updateStatus).not.toHaveBeenCalled();
    expect(deps.repository.recordStatusUpdate).not.toHaveBeenCalled();
  });
});

describe("updateApplicantStatusForAdmin", () => {
  it("fails before writing when the applicant does not exist", async () => {
    const deps = dependencies({ applicant: null });

    await expect(
      updateApplicantStatusForAdmin(
        { applicantId: "applicant-1", status: "offer", actor },
        deps,
      ),
    ).rejects.toThrow("Applicant not found");
    expect(deps.repository.updateStatus).not.toHaveBeenCalled();
  });

  it("persists the status and its established audit record first", async () => {
    const deps = dependencies();

    await expect(
      updateApplicantStatusForAdmin(
        { applicantId: "applicant-1", status: "manual_review", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, status: "manual_review" });
    expect(deps.repository.updateStatus).toHaveBeenCalledWith(
      "applicant-1",
      "manual_review",
    );
    expect(deps.repository.recordStatusUpdate).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      actor,
      before: "manual_review",
      after: "manual_review",
    });
  });

  it("notifies an existing portal profile using a normalised email lookup", async () => {
    const deps = dependencies({ profileId: "profile-1" });

    await updateApplicantStatusForAdmin(
      { applicantId: "applicant-1", status: "offer", actor },
      deps,
    );

    expect(deps.repository.findPortalProfileId).toHaveBeenCalledWith(
      "candidate@example.com",
    );
    expect(deps.notify).toHaveBeenCalledWith(
      "profile-1",
      "There's an offer waiting for you.",
    );
  });

  it("does not resend a decision email when the status is unchanged", async () => {
    const deps = dependencies({
      applicant: {
        status: "rejected",
        email: "candidate@example.com",
        fullName: "Ada Candidate",
      },
      profileId: "profile-1",
    });

    await updateApplicantStatusForAdmin(
      { applicantId: "applicant-1", status: "rejected", actor },
      deps,
    );

    // The original workflow still emits the in-app notification on a no-op,
    // but deliberately suppresses duplicate external email.
    expect(deps.notify).toHaveBeenCalledOnce();
    expect(deps.sendDecisionEmail).not.toHaveBeenCalled();
  });

  it("sends and audits a human decision email after a changed status", async () => {
    const deps = dependencies();

    await updateApplicantStatusForAdmin(
      { applicantId: "applicant-1", status: "rejected", actor },
      deps,
    );

    expect(deps.sendDecisionEmail).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      email: "Candidate@Example.com",
      fullName: "Ada Candidate",
      kind: "not_selected",
    });
    expect(deps.audit).toHaveBeenCalledWith({
      action: "applicant.decision_email",
      entityType: "applicant",
      entityId: "applicant-1",
      actorId: "admin-1",
      actorEmail: "admin@example.com",
      after: { kind: "not_selected", outcome: "sent" },
      metadata: { to: "Candidate@Example.com" },
    });
  });

  it("records a failed decision email without failing the status update", async () => {
    const emailError = new Error("provider unavailable");
    const deps = dependencies({
      sendDecisionEmail: vi.fn(async () => {
        throw emailError;
      }),
    });

    await expect(
      updateApplicantStatusForAdmin(
        { applicantId: "applicant-1", status: "waitlisted", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, status: "waitlisted" });
    expect(deps.logError).toHaveBeenCalledWith(
      "[admin] decision email failed (non-fatal):",
      emailError,
    );
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ after: { kind: "waitlisted", outcome: "failed" } }),
    );
  });

  it("delegates an interview invite and audits its true outcome", async () => {
    const inviteForInterview = vi.fn(async () => ({
      ok: false as const,
      error: "invite failed",
    }));
    const deps = dependencies({ inviteForInterview });

    await expect(
      updateApplicantStatusForAdmin(
        { applicantId: "applicant-1", status: "interview_invited", actor },
        deps,
      ),
    ).resolves.toEqual({ ok: true, status: "interview_invited" });
    expect(inviteForInterview).toHaveBeenCalledWith("applicant-1");
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "applicant.interview_invite",
        after: { status: "interview_invited", outcome: "failed" },
      }),
    );
  });

  it("sends forward milestone email only for a changed milestone", async () => {
    const deps = dependencies();

    await updateApplicantStatusForAdmin(
      { applicantId: "applicant-1", status: "shortlisted", actor },
      deps,
    );

    expect(deps.sendStatusEmail).toHaveBeenCalledWith({
      applicantId: "applicant-1",
      email: "Candidate@Example.com",
      fullName: "Ada Candidate",
      status: "shortlisted",
    });
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "applicant.status_email",
        after: { status: "shortlisted", outcome: "sent" },
      }),
    );
  });

  it("performs no contact side effects when the applicant has no email", async () => {
    const deps = dependencies({
      applicant: {
        status: "manual_review",
        email: null,
        fullName: "Ada Candidate",
      },
      inviteForInterview: vi.fn(async () => ({ ok: true as const })),
    });

    await updateApplicantStatusForAdmin(
      { applicantId: "applicant-1", status: "interview_invited", actor },
      deps,
    );

    expect(deps.repository.findPortalProfileId).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.sendDecisionEmail).not.toHaveBeenCalled();
    expect(deps.sendStatusEmail).not.toHaveBeenCalled();
    expect(deps.inviteForInterview).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });
});
