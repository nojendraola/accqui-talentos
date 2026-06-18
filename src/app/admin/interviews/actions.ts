"use server";

// Server actions for the interview system (Phase 1E).
//
// Every action independently re-verifies that the caller is an admin via the
// session client (the /admin layout guard is not enough — server actions are
// separately callable endpoints). Only after that check passes do we write
// with the service-role client (supabaseAdmin), and every write records an
// audit_logs row. Mirrors the pattern in src/app/admin/actions.ts.

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";
import { requireAdmin, type AdminContext } from "@/lib/admin/guards";
import { sendInterviewInvite } from "@/lib/email/resend";
import {
  notifyInterviewConfirmed,
  notifyInterviewCancelled,
} from "@/lib/email/interviewNotify";
import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import {
  APPLICATION_STATUSES,
  isInterviewOutcome,
  type ApplicationStatus,
  type InterviewOutcome,
} from "@/lib/admin/status";

// requireAdmin + AdminContext imported from @/lib/admin/guards.

// Pipeline rank of a status (its index in APPLICATION_STATUSES). Lets us bump a
// candidate forward without ever downgrading them — e.g. recording a "passed"
// outcome must not pull an "offer" candidate back to "interview_complete".
function rank(status: ApplicationStatus): number {
  const i = APPLICATION_STATUSES.indexOf(status);
  return i === -1 ? -1 : i;
}

// Note: "rejected"/"withdrawn"/"waitlisted" sit at the *end* of the pipeline
// array, so a naive rank() would treat them as "ahead" and block bumps. Treat
// those terminal/parked states as never-auto-advanced.
const NEVER_AUTO_ADVANCE: ReadonlySet<ApplicationStatus> = new Set([
  "waitlisted",
  "rejected",
  "withdrawn",
]);

// Bump an applicant's status to `target` only if that's a genuine forward move
// (higher pipeline rank) and the current status isn't a terminal/parked one.
// Returns the status actually in effect afterwards. Best-effort audit log.
async function maybeAdvanceStatus(
  db: ReturnType<typeof supabaseAdmin>,
  admin: AdminContext,
  applicantId: string,
  target: ApplicationStatus,
  reason: string,
): Promise<ApplicationStatus | null> {
  const { data: current } = await db
    .from("applicants")
    .select("status")
    .eq("id", applicantId)
    .maybeSingle();
  if (!current) return null;

  const from = current.status;
  if (NEVER_AUTO_ADVANCE.has(from)) return from;
  if (rank(target) <= rank(from)) return from; // never downgrade / no-op sideways

  const { error } = await db
    .from("applicants")
    .update({ status: target })
    .eq("id", applicantId);
  if (error) throw new Error(error.message);

  await db.from("audit_logs").insert({
    action: "applicant.status.update",
    entity_type: "applicant",
    entity_id: applicantId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { status: from },
    after: { status: target },
    context: { reason },
  });

  return target;
}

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
  const db = supabaseAdmin();

  try {
    const { data: applicant, error: readErr } = await db
      .from("applicants")
      .select("id, full_name, email, status")
      .eq("id", applicantId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!applicant) return { ok: false, error: "Applicant not found." };

    // Don't create a second interview for someone who already has one.
    const { data: existing } = await db
      .from("interviews")
      .select("id")
      .eq("applicant_id", applicantId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let interviewId: string;
    if (existing) {
      interviewId = existing.id;
    } else {
      const { data: created, error: insertErr } = await db
        .from("interviews")
        .insert({
          applicant_id: applicantId,
          approved_by: admin.userId,
          approved_at: new Date().toISOString(),
          outcome: "pending",
        })
        .select("id")
        .single();
      if (insertErr) throw new Error(insertErr.message);
      interviewId = created.id;

      await db.from("audit_logs").insert({
        action: "interview.approve",
        entity_type: "interview",
        entity_id: interviewId,
        actor_id: admin.userId,
        actor_email: admin.email,
        after: { applicant_id: applicantId, outcome: "pending" },
      });
    }

    // Advance the applicant (never downgrades).
    await maybeAdvanceStatus(
      db,
      admin,
      applicantId,
      "interview_invited",
      "interview.approve",
    );

    // Email the invite — best-effort. A provider hiccup must not fail approval;
    // the admin can always re-send by copying the booking link from the UI.
    try {
      const bookingUrl = `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`;
      await sendInterviewInvite(applicant.email, applicant.full_name, bookingUrl, {
        entityType: "applicant",
        entityId: applicantId,
      });
    } catch (e) {
      console.error("approveForInterview: invite email failed:", e);
    }

    revalidatePath("/admin/interviews");
    revalidatePath(`/admin/applications/${applicantId}`);
    revalidatePath("/admin/applications");
    revalidatePath("/admin");

    return { ok: true, interviewId };
  } catch (err) {
    console.error("approveForInterview error:", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not approve for interview.",
    };
  }
}

// ── Offered slots ────────────────────────────────────────────────────────────

export interface OfferedSlot {
  /** ISO 8601 start time (UTC). */
  start: string;
  durationMinutes: number;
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
  const db = supabaseAdmin();

  try {
    const { data: current, error: readErr } = await db
      .from("interviews")
      .select("id, applicant_id, offered_slots, scheduled_at")
      .eq("id", interviewId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!current) return { ok: false, error: "Interview not found." };

    // Normalise + validate every slot. A bad date sinks the whole save so the
    // admin fixes it rather than silently offering a junk time.
    const normalised: OfferedSlot[] = [];
    for (const s of slots) {
      const d = new Date((s?.start ?? "").trim());
      if (Number.isNaN(d.getTime())) {
        return { ok: false, error: "One of the slots has an invalid date and time." };
      }
      const dur = Number(s?.durationMinutes);
      normalised.push({
        start: d.toISOString(),
        durationMinutes: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 30,
      });
    }
    // De-dup by start time and order chronologically.
    const byStart = new Map(normalised.map((s) => [s.start, s]));
    const finalSlots = [...byStart.values()].sort((a, b) =>
      a.start < b.start ? -1 : a.start > b.start ? 1 : 0,
    );

    const prior = Array.isArray(current.offered_slots) ? current.offered_slots : [];
    const isFirstOffer = prior.length === 0;
    // pdf-lib-style: the generated Json type lacks an index signature for our
    // plain {start,durationMinutes} objects, so widen at the storage boundary.
    const slotsJson = finalSlots as unknown as Json;

    const { error: updateErr } = await db
      .from("interviews")
      .update({ offered_slots: slotsJson })
      .eq("id", interviewId);
    if (updateErr) throw new Error(updateErr.message);

    await db.from("audit_logs").insert({
      action: "interview.slots.offer",
      entity_type: "interview",
      entity_id: interviewId,
      actor_id: admin.userId,
      actor_email: admin.email,
      before: { offered_slots: prior as Json },
      after: { offered_slots: slotsJson },
    });

    // First offer + not yet booked: send the booking link so they pick a slot.
    if (isFirstOffer && finalSlots.length > 0 && !current.scheduled_at) {
      try {
        const { data: applicant } = await db
          .from("applicants")
          .select("email, full_name")
          .eq("id", current.applicant_id)
          .maybeSingle();
        if (applicant?.email) {
          const bookingUrl = `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`;
          await sendInterviewInvite(applicant.email, applicant.full_name, bookingUrl, {
            entityType: "applicant",
            entityId: current.applicant_id,
          });
        }
      } catch (e) {
        console.error("offerInterviewSlots: invite email failed (non-fatal):", e);
      }
    }

    revalidatePath("/admin/interviews");
    revalidatePath(`/admin/applications/${current.applicant_id}`);

    return { ok: true };
  } catch (err) {
    console.error("offerInterviewSlots error:", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not offer slots.",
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
  const db = supabaseAdmin();

  try {
    const { data: current, error: readErr } = await db
      .from("interviews")
      .select("applicant_id, scheduled_at, meeting_url")
      .eq("id", interviewId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!current) return { ok: false, error: "Interview not found." };

    // Normalise inputs. A datetime-local value ("2026-06-10T14:30") parses fine
    // through new Date(); blank → null (clears the field).
    const rawScheduled = (details.scheduled_at ?? "").trim();
    let scheduledIso: string | null = null;
    if (rawScheduled) {
      const d = new Date(rawScheduled);
      if (Number.isNaN(d.getTime())) {
        return { ok: false, error: "That date and time doesn't look right." };
      }
      scheduledIso = d.toISOString();
    }
    const rawUrl = (details.meeting_url ?? "").trim();
    const meetingUrl = rawUrl.length > 0 ? rawUrl : null;

    const { error: updateErr } = await db
      .from("interviews")
      .update({ scheduled_at: scheduledIso, meeting_url: meetingUrl })
      .eq("id", interviewId);
    if (updateErr) throw new Error(updateErr.message);

    await db.from("audit_logs").insert({
      action: "interview.details.update",
      entity_type: "interview",
      entity_id: interviewId,
      actor_id: admin.userId,
      actor_email: admin.email,
      before: {
        scheduled_at: current.scheduled_at,
        meeting_url: current.meeting_url,
      },
      after: { scheduled_at: scheduledIso, meeting_url: meetingUrl },
    });

    // If we now have a confirmed time, treat the interview as booked.
    if (scheduledIso) {
      await maybeAdvanceStatus(
        db,
        admin,
        current.applicant_id,
        "interview_booked",
        "interview.details.update",
      );
    }

    // Email the candidate when a real time is set or changed (a new time, or a
    // meeting link added to an already-booked one). `updated` distinguishes a
    // reschedule (a time already existed) from the first confirmation.
    const timeOrLinkChanged =
      !!scheduledIso &&
      (scheduledIso !== current.scheduled_at || meetingUrl !== current.meeting_url);
    if (timeOrLinkChanged) {
      try {
        await notifyInterviewConfirmed(interviewId, {
          updated: Boolean(current.scheduled_at),
        });
      } catch (mailErr) {
        console.error("recordInterviewDetails: email failed (non-fatal):", mailErr);
      }
    }

    revalidatePath("/admin/interviews");
    revalidatePath(`/admin/applications/${current.applicant_id}`);

    return { ok: true };
  } catch (err) {
    console.error("recordInterviewDetails error:", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not save interview details.",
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
  const next = outcome as InterviewOutcome;
  const db = supabaseAdmin();

  try {
    const { data: current, error: readErr } = await db
      .from("interviews")
      .select("applicant_id, outcome, notes")
      .eq("id", interviewId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!current) return { ok: false, error: "Interview not found." };

    const trimmedNotes = (notes ?? "").trim();
    const { error: updateErr } = await db
      .from("interviews")
      .update({ outcome: next, notes: trimmedNotes.length ? trimmedNotes : null })
      .eq("id", interviewId);
    if (updateErr) throw new Error(updateErr.message);

    await db.from("audit_logs").insert({
      action: "interview.outcome.update",
      entity_type: "interview",
      entity_id: interviewId,
      actor_id: admin.userId,
      actor_email: admin.email,
      before: { outcome: current.outcome, notes: current.notes },
      after: { outcome: next, notes: trimmedNotes || null },
    });

    // A decisive outcome means the interview has actually happened — mark the
    // applicant interview_complete (whatever the verdict; the outcome itself
    // carries pass/fail). Reschedule/cancel/pending don't move the pipeline.
    const DECISIVE: ReadonlySet<InterviewOutcome> = new Set([
      "passed",
      "failed",
      "no_show",
    ]);
    if (DECISIVE.has(next)) {
      await maybeAdvanceStatus(
        db,
        admin,
        current.applicant_id,
        "interview_complete",
        "interview.outcome.update",
      );
    }

    revalidatePath("/admin/interviews");
    revalidatePath(`/admin/applications/${current.applicant_id}`);
    revalidatePath("/admin");

    return { ok: true };
  } catch (err) {
    console.error("recordInterviewOutcome error:", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not save outcome.",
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
  const db = supabaseAdmin();

  try {
    const { data: current, error: readErr } = await db
      .from("interviews")
      .select("applicant_id, scheduled_at, outcome")
      .eq("id", interviewId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!current) return { ok: false, error: "Interview not found." };

    const { error: updateErr } = await db
      .from("interviews")
      .update({ outcome: "cancelled", scheduled_at: null })
      .eq("id", interviewId);
    if (updateErr) throw new Error(updateErr.message);

    await db.from("audit_logs").insert({
      action: "interview.cancel",
      entity_type: "interview",
      entity_id: interviewId,
      actor_id: admin.userId,
      actor_email: admin.email,
      before: { outcome: current.outcome, scheduled_at: current.scheduled_at },
      after: { outcome: "cancelled", scheduled_at: null },
    });

    // Tell the candidate it's off. Best-effort; never fail the cancel on email.
    try {
      await notifyInterviewCancelled(interviewId);
    } catch (mailErr) {
      console.error("cancelInterview: cancellation email failed (non-fatal):", mailErr);
    }

    revalidatePath("/admin/interviews");
    revalidatePath(`/admin/applications/${current.applicant_id}`);

    return { ok: true };
  } catch (err) {
    console.error("cancelInterview error:", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not cancel the interview.",
    };
  }
}
