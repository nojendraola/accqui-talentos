"use server";

// GDPR self-service server actions.
//
// Both actions re-verify the caller is signed in via their session cookie —
// they never trust client-supplied identity. Writes use supabaseAdmin()
// because the RLS policies for these columns require privileged access, but
// we only act on rows that match the verified user's email, so the scope is
// tight. An audit_logs row is written for every GDPR action so the founder
// has a durable record.

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

type AuditInsert = Database["public"]["Tables"]["audit_logs"]["Insert"];

// ── helpers ───────────────────────────────────────────────────────────────────

async function getVerifiedUser() {
  const supabase = await supabaseServer();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user || !user.email) return null;
  return user;
}

async function writeAuditLog(entry: AuditInsert) {
  const admin = supabaseAdmin();
  // Audit failures are non-fatal — we log to console so the error surfaces
  // in Vercel logs without breaking the user-facing action.
  const { error } = await admin.from("audit_logs").insert(entry);
  if (error) console.error("audit_logs insert failed:", error);
}

/** Union rows by id, keeping one per id. Used to merge the two applicant reads
 *  (by user_id and by email) without a PostgREST `.or()` — see below. */
function dedupeById<T extends { id: string }>(rows: T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) byId.set(row.id, row);
  return [...byId.values()];
}

// ── exportMyData ─────────────────────────────────────────────────────────────

/**
 * Gathers everything Accqui holds for the signed-in user and returns it as a
 * JSON string. Uploads metadata (not file bytes) is included so the user can
 * see what files we hold and request removal. Sets data_export_requested_at
 * on every matching applicant row and writes an audit log.
 */
export async function exportMyData(): Promise<
  { ok: true; json: string } | { ok: false; error: string }
> {
  const user = await getVerifiedUser();
  if (!user || !user.email) {
    return { ok: false, error: "You must be signed in to export your data." };
  }

  const email = user.email.toLowerCase();
  const admin = supabaseAdmin();

  try {
    // 1. Fetch profile and applicants. Applicants match on user_id OR email
    //    (rows created before sign-in have no user_id yet). We run two
    //    parameterised .eq() reads and union them, rather than interpolating the
    //    email into a PostgREST `.or()` string: this runs on the service role,
    //    and an address containing a PostgREST metacharacter (a comma) could
    //    break out of the `email.eq.` predicate and widen the read. A UUID is
    //    safe to interpolate; a user-derived email is not.
    const [
      profileResult,
      applicantsByIdResult,
      applicantsByEmailResult,
      waitlistResult,
      storiesResult,
    ] = await Promise.all([
      admin.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      admin.from("applicants").select("*").eq("user_id", user.id),
      admin.from("applicants").select("*").eq("email", email),
      // The homepage's primary audience: waitlist rows match on email.
      admin
        .from("waitlist")
        .select("id, email, city, source, referrer, created_at")
        .eq("email", email),
      // Stories are anonymous unless an email was left — only those rows
      // are matchable (and exportable) by definition.
      admin
        .from("story_submissions")
        .select(
          "id, created_at, ever_rented, city, story, discovered_after, issues, challenged, wished_existed, consent_research, consent_publish, wants_updates, email",
        )
        .eq("email", email),
    ]);

    const applicantRows = dedupeById([
      ...(applicantsByIdResult.data ?? []),
      ...(applicantsByEmailResult.data ?? []),
    ]);
    const applicantIds = applicantRows.map((a) => a.id);

    // 2. Fetch related rows only if we have applicant IDs to avoid the
    //    PostgREST error that arises from an empty `.in()` filter.
    const [
      answersResult,
      researchResult,
      uploadsResult,
      audioResult,
      feedbackResult,
    ] = await Promise.all([
      applicantIds.length
        ? admin.from("candidate_answers").select("*").in("applicant_id", applicantIds)
        : Promise.resolve({ data: [] as Database["public"]["Tables"]["candidate_answers"]["Row"][] }),
      applicantIds.length
        ? admin.from("research_responses").select("*").in("applicant_id", applicantIds)
        : Promise.resolve({ data: [] as Database["public"]["Tables"]["research_responses"]["Row"][] }),
      // Uploads can match on either user_id or applicant_id.
      applicantIds.length
        ? admin
            .from("uploads")
            .select("id, kind, bucket, filename, mime_type, size_bytes, created_at, applicant_id")
            .or(`user_id.eq.${user.id},applicant_id.in.(${applicantIds.join(",")})`)
        : admin
            .from("uploads")
            .select("id, kind, bucket, filename, mime_type, size_bytes, created_at, applicant_id")
            .eq("user_id", user.id),
      // Audio submissions — metadata only (no audio bytes). Guard empty .in()
      // the same way as the other queries above.
      applicantIds.length
        ? admin
            .from("candidate_audio_submissions")
            .select(
              "id, applicant_id, question_id, provider, duration_seconds, transcript, consent_given, audio_storage_consent_given, created_at, deleted_at",
            )
            .in("applicant_id", applicantIds)
        : Promise.resolve({
            data: [] as Database["public"]["Tables"]["candidate_audio_submissions"]["Row"][],
          }),
      // Interview feedback — candidate-safe fields only; only include reports
      // that have been sent (feedback_status = 'sent') so the candidate never
      // sees a draft or an internally-blocked piece of feedback.
      applicantIds.length
        ? admin
            .from("candidate_feedback_reports")
            .select(
              "id, interview_id, role_applied_for, thank_you_message, what_went_well, strengths, improvement_areas, role_specific_feedback, communication_feedback, suggested_next_steps, recommended_learning_areas, future_fit_note, encouragement, sent_at",
            )
            .in("applicant_id", applicantIds)
            .eq("feedback_status", "sent")
        : Promise.resolve({
            data: [] as Pick<
              Database["public"]["Tables"]["candidate_feedback_reports"]["Row"],
              | "id"
              | "interview_id"
              | "role_applied_for"
              | "thank_you_message"
              | "what_went_well"
              | "strengths"
              | "improvement_areas"
              | "role_specific_feedback"
              | "communication_feedback"
              | "suggested_next_steps"
              | "recommended_learning_areas"
              | "future_fit_note"
              | "encouragement"
              | "sent_at"
            >[],
          }),
    ]);

    const payload = {
      exported_at: new Date().toISOString(),
      user: { id: user.id, email: user.email },
      profile: profileResult.data ?? null,
      applications: applicantRows,
      candidate_answers: answersResult.data ?? [],
      research_responses: researchResult.data ?? [],
      // File bytes are NOT included — only metadata. To obtain a copy of a
      // file, please write to hello@accqui.com with the filename listed here.
      uploads_metadata: uploadsResult.data ?? [],
      // Audio submission metadata — transcripts included but audio bytes are
      // not stored server-side unless audio_storage_consent_given is true.
      audio_submissions: audioResult.data ?? [],
      // Feedback reports — only those that have been approved and sent.
      // Internal notes, AI scores, and admin-only fields are excluded.
      interview_feedback: feedbackResult.data ?? [],
      // The homepage's own primary CTA must be covered by its own promise:
      // "your data is yours" includes a bare waitlist signup.
      waitlist: waitlistResult.data ?? [],
      // Renting stories that carry this email (anonymous stories cannot be
      // matched to anyone — that's the point of them).
      renting_stories: storiesResult.data ?? [],
    };

    const jsonString = JSON.stringify(payload, null, 2);

    // Mark all matching applicant rows as exported.
    if (applicantIds.length) {
      const now = new Date().toISOString();
      await admin
        .from("applicants")
        .update({ data_export_requested_at: now })
        .in("id", applicantIds);
    }

    // Audit log.
    await writeAuditLog({
      action: "gdpr.export",
      actor_id: user.id,
      actor_email: email,
      entity_type: "applicant",
      entity_id: applicantIds[0] ?? null,
      context: { applicant_count: applicantIds.length },
    });

    return { ok: true, json: jsonString };
  } catch (err) {
    console.error("exportMyData error:", err);
    return {
      ok: false,
      error:
        "Something went wrong gathering your data. Please try again or write to hello@accqui.com.",
    };
  }
}

// ── requestDeletion ───────────────────────────────────────────────────────────

/**
 * Flags the signed-in user's applicant rows for deletion by setting
 * data_deletion_requested_at = now(). The founder actions these within 30 days
 * per the GDPR policy. We do not hard-delete here — that step is human-reviewed
 * to ensure any contractual obligations are satisfied first. An audit log is
 * written so there is a durable record of the request.
 */
export async function requestDeletion(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const user = await getVerifiedUser();
  if (!user || !user.email) {
    return { ok: false, error: "You must be signed in to request deletion." };
  }

  const email = user.email.toLowerCase();
  const admin = supabaseAdmin();

  try {
    // Find all applicant rows for this user — two parameterised .eq() reads
    // unioned, not an interpolated .or() (see exportMyData for why: the email is
    // user-derived and this runs on the service role).
    const [byIdRes, byEmailRes] = await Promise.all([
      admin.from("applicants").select("id").eq("user_id", user.id),
      admin.from("applicants").select("id").eq("email", email),
    ]);
    if (byIdRes.error) throw byIdRes.error;
    if (byEmailRes.error) throw byEmailRes.error;

    const applicantIds = [
      ...new Set(
        [...(byIdRes.data ?? []), ...(byEmailRes.data ?? [])].map((a) => a.id),
      ),
    ];

    if (applicantIds.length) {
      const now = new Date().toISOString();
      const { error: updateErr } = await admin
        .from("applicants")
        .update({ data_deletion_requested_at: now })
        .in("id", applicantIds);
      if (updateErr) throw updateErr;
    }

    // Waitlist rows and story emails don't need the 30-day manual runbook —
    // neither carries retention obligations, so the promise is kept
    // immediately: the signup is deleted, the story is anonymised (the
    // anonymous story itself stays — that's what consent_research covers;
    // the EMAIL was only ever for the insights opt-in).
    const { data: deletedWaitlist, error: wlErr } = await admin
      .from("waitlist")
      .delete()
      .eq("email", email)
      .select("id");
    if (wlErr) throw wlErr;
    const { data: anonymisedStories, error: stErr } = await admin
      .from("story_submissions")
      .update({ email: null, wants_updates: false })
      .eq("email", email)
      .select("id");
    if (stErr) throw stErr;

    // Audit log — written even if no applicant rows exist, so the founder
    // knows the request came in.
    await writeAuditLog({
      action: "gdpr.deletion_requested",
      actor_id: user.id,
      actor_email: email,
      entity_type: "applicant",
      entity_id: applicantIds[0] ?? null,
      context: {
        applicant_count: applicantIds.length,
        waitlist_rows_deleted: (deletedWaitlist ?? []).length,
        story_emails_anonymised: (anonymisedStories ?? []).length,
        note: "Applicant rows soft-flagged (founder hard-deletes within 30 days). Waitlist deleted + story emails anonymised immediately.",
      },
    });

    return { ok: true };
  } catch (err) {
    console.error("requestDeletion error:", err);
    return {
      ok: false,
      error:
        "Something went wrong submitting your request. Please try again or write to hello@accqui.com.",
    };
  }
}
