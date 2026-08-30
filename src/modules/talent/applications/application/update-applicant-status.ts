import {
  decisionEmailKindForStatus,
  notificationForStatus,
  sendsForwardStatusEmail,
  type ApplicationDecisionEmailKind,
  type ApplicationStatus,
} from "../domain/application-status";

export interface ApplicantStatusSnapshot {
  status: ApplicationStatus;
  email: string | null;
  fullName: string | null;
}

export interface ApplicantStatusActor {
  userId: string;
  email: string;
}

export interface ApplicantStatusRepository {
  findApplicant(applicantId: string): Promise<ApplicantStatusSnapshot | null>;
  updateStatus(applicantId: string, status: ApplicationStatus): Promise<void>;
  recordStatusUpdate(input: {
    applicantId: string;
    actor: ApplicantStatusActor;
    before: ApplicationStatus;
    after: ApplicationStatus;
    reason?: string;
  }): Promise<void>;
  findPortalProfileId(email: string): Promise<string | null>;
}

export type ApplicantEmailOutcome = "sent" | "skipped" | "failed";

export interface ApplicantStatusAuditEvent {
  action:
    | "applicant.decision_email"
    | "applicant.interview_invite"
    | "applicant.status_email";
  entityType: "applicant";
  entityId: string;
  actorId: string;
  actorEmail: string;
  after: Record<string, unknown>;
  metadata: { to: string };
}

export interface UpdateApplicantStatusDependencies {
  repository: ApplicantStatusRepository;
  notify(profileId: string, title: string): Promise<void>;
  sendDecisionEmail(input: {
    applicantId: string;
    email: string;
    fullName: string;
    kind: ApplicationDecisionEmailKind;
  }): Promise<ApplicantEmailOutcome>;
  sendStatusEmail(input: {
    applicantId: string;
    email: string;
    fullName: string;
    status: ApplicationStatus;
  }): Promise<ApplicantEmailOutcome>;
  inviteForInterview?: (
    applicantId: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  audit(event: ApplicantStatusAuditEvent): Promise<void>;
  logError(message: string, error: unknown): void;
}

export interface UpdateApplicantStatusInput {
  applicantId: string;
  status: ApplicationStatus;
  actor: ApplicantStatusActor;
}

/**
 * Apply an admin-selected application status for an already-authorised actor.
 *
 * Side-effect order and best-effort behavior intentionally match the original
 * server action. The primary status write is the boundary: failures before it
 * throw, while notification, email, invite and audit failures never roll it
 * back or change the successful result.
 */
export async function updateApplicantStatusForAdmin(
  input: UpdateApplicantStatusInput,
  dependencies: UpdateApplicantStatusDependencies,
): Promise<{ ok: true; status: ApplicationStatus }> {
  const current = await dependencies.repository.findApplicant(input.applicantId);
  if (!current) throw new Error("Applicant not found");

  const before = current.status;
  await dependencies.repository.updateStatus(input.applicantId, input.status);
  await dependencies.repository.recordStatusUpdate({
    applicantId: input.applicantId,
    actor: input.actor,
    before,
    after: input.status,
  });

  const notification = notificationForStatus(input.status);
  if (notification && current.email) {
    const profileId = await dependencies.repository.findPortalProfileId(
      current.email.toLowerCase(),
    );
    if (profileId) await dependencies.notify(profileId, notification);
  }

  const changed = before !== input.status;
  const decisionKind = decisionEmailKindForStatus(input.status);
  if (decisionKind && changed && current.email) {
    let outcome: ApplicantEmailOutcome;
    try {
      outcome = await dependencies.sendDecisionEmail({
        applicantId: input.applicantId,
        email: current.email,
        fullName: current.fullName ?? "",
        kind: decisionKind,
      });
    } catch (error) {
      dependencies.logError("[admin] decision email failed (non-fatal):", error);
      outcome = "failed";
    }
    await dependencies.audit({
      action: "applicant.decision_email",
      entityType: "applicant",
      entityId: input.applicantId,
      actorId: input.actor.userId,
      actorEmail: input.actor.email,
      after: { kind: decisionKind, outcome },
      metadata: { to: current.email },
    });
  }

  if (input.status === "interview_invited" && changed && current.email) {
    let outcome: "sent" | "failed" = "failed";
    try {
      const invitation = dependencies.inviteForInterview
        ? await dependencies.inviteForInterview(input.applicantId)
        : { ok: false as const, error: "Interview invitation is unavailable." };
      outcome = invitation.ok ? "sent" : "failed";
      if (!invitation.ok) {
        dependencies.logError(
          "[admin] interview invite delegation failed (non-fatal):",
          invitation.error,
        );
      }
    } catch (error) {
      dependencies.logError(
        "[admin] interview invite delegation threw (non-fatal):",
        error,
      );
    }
    await dependencies.audit({
      action: "applicant.interview_invite",
      entityType: "applicant",
      entityId: input.applicantId,
      actorId: input.actor.userId,
      actorEmail: input.actor.email,
      after: { status: input.status, outcome },
      metadata: { to: current.email },
    });
  }

  if (
    sendsForwardStatusEmail(input.status) &&
    changed &&
    current.email
  ) {
    let outcome: ApplicantEmailOutcome;
    try {
      outcome = await dependencies.sendStatusEmail({
        applicantId: input.applicantId,
        email: current.email,
        fullName: current.fullName ?? "",
        status: input.status,
      });
    } catch (error) {
      dependencies.logError("[admin] status email failed (non-fatal):", error);
      outcome = "failed";
    }
    await dependencies.audit({
      action: "applicant.status_email",
      entityType: "applicant",
      entityId: input.applicantId,
      actorId: input.actor.userId,
      actorEmail: input.actor.email,
      after: { status: input.status, outcome },
      metadata: { to: current.email },
    });
  }

  return { ok: true, status: input.status };
}
