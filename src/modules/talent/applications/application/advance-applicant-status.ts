import { shouldAutoAdvanceApplicationStatus, type ApplicationStatus } from "../domain/application-status";
import type {
  ApplicantStatusActor,
  ApplicantStatusRepository,
} from "./update-applicant-status";

export interface AdvanceApplicantStatusInput {
  applicantId: string;
  target: ApplicationStatus;
  reason: string;
  actor: ApplicantStatusActor;
}

/**
 * Advance an applicant only when the target is a genuine forward move.
 * Terminal and parked states are never changed by automatic workflows.
 */
export async function advanceApplicantStatus(
  input: AdvanceApplicantStatusInput,
  repository: ApplicantStatusRepository,
): Promise<ApplicationStatus | null> {
  const current = await repository.findApplicant(input.applicantId);
  if (!current) return null;
  if (!shouldAutoAdvanceApplicationStatus(current.status, input.target)) {
    return current.status;
  }

  await repository.updateStatus(input.applicantId, input.target);
  await repository.recordStatusUpdate({
    applicantId: input.applicantId,
    actor: input.actor,
    before: current.status,
    after: input.target,
    reason: input.reason,
  });
  return input.target;
}
