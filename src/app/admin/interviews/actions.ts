"use server";

// Server actions for the interview system (Phase 1E).
//
// Every action independently re-verifies that the caller is an admin via the
// session client (the /admin layout guard is not enough — server actions are
// separately callable endpoints). Only after that check passes do we write
// with the service-role client (supabaseAdmin), and every write records an
// audit_logs row. Mirrors the pattern in src/app/admin/actions.ts.

import { requireAdmin } from "@/lib/admin/guards";
import { approveApplicantForInterview } from "@/modules/talent/interviews/application/approve-for-interview";
import { createInterviewApprovalDependencies } from "@/modules/talent/interviews/infrastructure/interview-approval-dependencies";
import { revalidateInterviewApproval } from "@/modules/talent/interviews/presentation/revalidate-interview-approval";
import { offerSlotsForInterview } from "@/modules/talent/interviews/application/offer-interview-slots";
import type { OfferedSlot } from "@/modules/talent/interviews/domain/offered-slots";
import { createInterviewSlotDependencies } from "@/modules/talent/interviews/infrastructure/interview-slot-dependencies";
import { revalidateInterviewSlots } from "@/modules/talent/interviews/presentation/revalidate-interview-slots";
import { recordDetailsForInterview } from "@/modules/talent/interviews/application/record-interview-details";
import { createInterviewDetailsDependencies } from "@/modules/talent/interviews/infrastructure/interview-details-dependencies";
import { revalidateInterviewDetails } from "@/modules/talent/interviews/presentation/revalidate-interview-details";
import { recordOutcomeForInterview } from "@/modules/talent/interviews/application/record-interview-outcome";
import { isInterviewOutcome } from "@/modules/talent/interviews/domain/outcome";
import { createInterviewOutcomeDependencies } from "@/modules/talent/interviews/infrastructure/interview-outcome-dependencies";
import { revalidateInterviewOutcome } from "@/modules/talent/interviews/presentation/revalidate-interview-outcome";
import { cancelInterviewForAdmin } from "@/modules/talent/interviews/application/cancel-interview";
import { createInterviewCancellationDependencies } from "@/modules/talent/interviews/infrastructure/interview-cancellation-dependencies";
import { revalidateInterviewCancellation } from "@/modules/talent/interviews/presentation/revalidate-interview-cancellation";

/**
 * Approve a shortlisted candidate for interview. Creates an interviews row
 * (outcome 'pending'), advances the applicant to 'interview_invited', and
 * emails the candidate a /book/<interviewId> link. Idempotent-ish: if an
 * interview already exists for this applicant we return it rather than
 * creating a duplicate.
 */
export async function approveForInterview(
  applicantId: string,
): Promise<{ ok: true; interviewId: string } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const result = await approveApplicantForInterview(
    { applicantId, actor: admin },
    createInterviewApprovalDependencies(),
  );
  if (!result.ok) return result;

  try {
    revalidateInterviewApproval(applicantId);
    return result;
  } catch (error) {
    console.error("approveForInterview error:", error);
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not approve for interview.",
    };
  }
}

/**
 * Offer a candidate a set of interview time slots to pick from on their /book
 * page. Replaces any previously-offered slots. On the FIRST offer (the interview
 * had none) we also (re)send the booking-link email so the candidate knows to
 * pick; later edits do not auto-email (use the "Send booking link" button to
 * resend). Slots are validated + normalised to ISO here; the candidate's pick is
 * re-validated against this stored set server-side.
 */
export async function offerInterviewSlots(
  interviewId: string,
  slots: OfferedSlot[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const result = await offerSlotsForInterview(
    { interviewId, slots, actor: admin },
    createInterviewSlotDependencies(),
  );
  if (!result.ok) return result;

  try {
    revalidateInterviewSlots(result.applicantId);
    return { ok: true };
  } catch (error) {
    console.error("offerInterviewSlots error:", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not offer slots.",
    };
  }
}

export interface InterviewDetailsInput {
  scheduled_at?: string | null; // ISO 8601 (from a datetime-local input)
  meeting_url?: string | null;
}

/**
 * Record the booked details for an interview (time + meeting link). If a time
 * is set and the candidate is still at/under 'interview_invited', advances them
 * to 'interview_booked'. Never downgrades.
 */
export async function recordInterviewDetails(
  interviewId: string,
  details: InterviewDetailsInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const result = await recordDetailsForInterview(
    {
      interviewId,
      details: {
        scheduledAt: details.scheduled_at,
        meetingUrl: details.meeting_url,
      },
      actor: admin,
    },
    createInterviewDetailsDependencies(),
  );
  if (!result.ok) return result;

  try {
    revalidateInterviewDetails(result.applicantId);
    return { ok: true };
  } catch (error) {
    console.error("recordInterviewDetails error:", error);
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not save interview details.",
    };
  }
}

/**
 * Record an interview outcome (+ optional notes). A decisive outcome
 * (passed / failed / no_show) advances the applicant to 'interview_complete'
 * if they aren't already further along — never downgrading. 'pending',
 * 'rescheduled' and 'cancelled' leave the applicant status untouched.
 */
export async function recordInterviewOutcome(
  interviewId: string,
  outcome: string,
  notes?: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();

  if (!isInterviewOutcome(outcome)) {
    return { ok: false, error: `Invalid outcome: ${outcome}` };
  }
  const result = await recordOutcomeForInterview(
    { interviewId, outcome, notes, actor: admin },
    createInterviewOutcomeDependencies(),
  );
  if (!result.ok) return result;

  try {
    revalidateInterviewOutcome(result.applicantId);
    return { ok: true };
  } catch (error) {
    console.error("recordInterviewOutcome error:", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not save outcome.",
    };
  }
}

/**
 * Cancel an interview: mark the outcome 'cancelled', CLEAR the booked time (so
 * every surface stops showing it as booked), and email the candidate. The
 * applicant's pipeline status is left as-is — re-inviting/offering new times is
 * the way back. Best-effort email.
 */
export async function cancelInterview(
  interviewId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const result = await cancelInterviewForAdmin(
    { interviewId, actor: admin },
    createInterviewCancellationDependencies(),
  );
  if (!result.ok) return result;

  try {
    revalidateInterviewCancellation(result.applicantId);
    return { ok: true };
  } catch (error) {
    console.error("cancelInterview error:", error);
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not cancel the interview.",
    };
  }
}
