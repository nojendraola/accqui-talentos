"use server";

// Public renting-review server action. Writes with the service-role client on
// the server: one review_submissions row + N per-entity reviews rows, then the
// email onto the existing waitlist table (dedupe-safe), then a best-effort
// thank-you email. Mirrors joinWaitlistAction's shape and error handling.
import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendRentingReviewThanks } from "@/lib/email/resend";
import { clientIpHash } from "@/lib/review/ip";

// Pragmatic shape check, not full RFC 5322 — matches waitlist-actions.ts.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The endpoint is anonymous: cap submissions per IP over this window so it can't
// be used to flood rows/stats or amplify the thank-you email.
const SUBMIT_PER_IP = 5;
const SUBMIT_WINDOW_MS = 5 * 60_000;

const REVIEWING_WHO = new Set(["landlord", "both", "agent"]);

// Ratings are attacker-controllable on an anonymous action; clamp to 0..5
// (0 = unset) so one crafted row can't poison the admin averages / stats.
function clampRating(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(5, n));
}

type Entity = { name: string; rating: number; text: string; flags: string[] };

export type ReviewPayload = {
  frustration: string;
  reviewingWho: "landlord" | "both" | "agent";
  landlord: Entity | null;
  agent: Entity | null;
  property: {
    address: string;
    postcode: string;
    area: string;
    rating: number;
    text: string;
    flags: string[];
  };
  area: { name: string; rating: number; text: string; flags: string[] };
  overall: { title: string; rating: number };
  // Lightning round — plain text, validated in the app (matches the enum-free
  // house style). "" when unanswered.
  stayLength: string;
  rentAgain: string;
  depositReturned: string;
  rentAmount: string;
  isStudent: boolean;
  university: string | null;
  name: string;
  email: string;
  consentGiveaway: boolean;
  consentPublic: boolean;
  // Ties any optional photos uploaded during the flow to this submission.
  draftId: string | null;
};

// Flags come from the client as an array of chip labels. Trim, drop empties,
// and hard-cap count + length so a crafted payload can't bloat the row.
function cleanFlags(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((x) => String(x ?? "").trim())
    .filter((s) => s !== "")
    .slice(0, 12)
    .map((s) => s.slice(0, 60));
}

export async function submitRentingReview(
  payload: ReviewPayload,
): Promise<{ ok: boolean }> {
  try {
    const email = String(payload.email ?? "").trim().toLowerCase();
    if (email.length > 320 || !EMAIL_RE.test(email)) {
      return { ok: false };
    }

    const name = String(payload.name ?? "").trim();
    // Default the nested objects so a crafted payload (property/area omitted or
    // null) can't throw mid-write and leave a committed, dimensionless orphan.
    const property = payload.property ?? {
      address: "",
      postcode: "",
      area: "",
      rating: 0,
      text: "",
      flags: [],
    };
    const areaData = payload.area ?? { name: "", rating: 0, text: "", flags: [] };
    const propertyPostcode =
      String(property?.postcode ?? "").trim().toUpperCase() || null;
    const propertyArea = String(property?.area ?? "").trim() || null;

    // Stored on the submission AND used to stamp photos, so the reaper can
    // reconcile a photo whose stamp was lost back to its committed review.
    const draftId = String(payload.draftId ?? "").trim();
    const draftIdOk = /^[a-zA-Z0-9-]{8,64}$/.test(draftId);

    const h = await headers();
    const db = supabaseAdmin();
    const ipHash = clientIpHash(h);

    // Per-IP throttle — ATOMIC (single-statement counter), BEFORE any write or
    // email, and fail CLOSED on error so a transient blip can't drop the guard.
    const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
      p_bucket: `review-submit:${ipHash}`,
      p_window_seconds: SUBMIT_WINDOW_MS / 1000,
      p_max: SUBMIT_PER_IP,
    });
    if (rlError || allowed === false) {
      return { ok: false };
    }

    // 1) Top-level submission. Select the id back — the reviews rows fan out
    //    from it.
    const { data: submission, error: submissionError } = await db
      .from("review_submissions")
      .insert({
        reviewing_who: REVIEWING_WHO.has(String(payload.reviewingWho))
          ? payload.reviewingWho
          : null,
        frustration: String(payload.frustration ?? "").trim() || null,
        property_address: String(property?.address ?? "").trim() || null,
        property_postcode: propertyPostcode,
        property_area: propertyArea,
        // still_living retired in 0024; stay_length replaces it.
        still_living: null,
        stay_length: String(payload.stayLength ?? "").trim() || null,
        rent_again: String(payload.rentAgain ?? "").trim() || null,
        deposit_returned: String(payload.depositReturned ?? "").trim() || null,
        rent_amount: String(payload.rentAmount ?? "").trim() || null,
        is_student: payload.isStudent ?? null,
        university: payload.isStudent
          ? String(payload.university ?? "").trim() || null
          : null,
        contact_name: name || null,
        contact_email: email,
        overall_title: String(payload.overall?.title ?? "").trim() || null,
        overall_rating: clampRating(payload.overall?.rating) || null,
        consent_giveaway: payload.consentGiveaway ?? null,
        consent_public: payload.consentPublic ?? null,
        source: "waitlist-review",
        referrer: h.get("referer"),
        user_agent: h.get("user-agent"),
        ip_hash: ipHash,
        draft_id: draftIdOk ? draftId : null,
      })
      .select("id")
      .single();

    if (submissionError || !submission) {
      console.error(
        "[review] submission insert failed:",
        submissionError?.message,
      );
      return { ok: false };
    }

    // 2) Per-entity reviews. Landlord/agent only when present; property + area
    //    always. postcode/area carry the property's location so the (kind)/
    //    (postcode) indexes are populated.
    const rows: Array<{
      submission_id: string;
      kind: "landlord" | "agent" | "property" | "area";
      subject_name: string | null;
      rating: number;
      body: string;
      flags: string[];
      postcode: string | null;
      area: string | null;
    }> = [];

    if (payload.landlord) {
      rows.push({
        submission_id: submission.id,
        kind: "landlord",
        subject_name: String(payload.landlord.name ?? "").trim() || null,
        rating: clampRating(payload.landlord.rating),
        body: String(payload.landlord.text ?? "").trim(),
        flags: cleanFlags(payload.landlord.flags),
        postcode: propertyPostcode,
        area: propertyArea,
      });
    }

    if (payload.agent) {
      rows.push({
        submission_id: submission.id,
        kind: "agent",
        subject_name: String(payload.agent.name ?? "").trim() || null,
        rating: clampRating(payload.agent.rating),
        body: String(payload.agent.text ?? "").trim(),
        flags: cleanFlags(payload.agent.flags),
        postcode: propertyPostcode,
        area: propertyArea,
      });
    }

    rows.push({
      submission_id: submission.id,
      kind: "property",
      subject_name: null,
      rating: clampRating(property.rating),
      body: String(property.text ?? "").trim(),
      flags: cleanFlags(property.flags),
      postcode: propertyPostcode,
      area: propertyArea,
    });

    rows.push({
      submission_id: submission.id,
      kind: "area",
      subject_name: null,
      rating: clampRating(areaData.rating),
      body: String(areaData.text ?? "").trim(),
      flags: cleanFlags(areaData.flags),
      postcode: propertyPostcode,
      area: String(areaData.name ?? "").trim() || propertyArea,
    });

    const { error: reviewsError } = await db.from("reviews").insert(rows);
    if (reviewsError) {
      console.error("[review] reviews insert failed:", reviewsError.message);
      // Roll back the just-committed submission so it isn't a dimensionless
      // orphan counted by the dashboard / public stats, and so the user's
      // resubmit doesn't double-count. Best effort.
      await db.from("review_submissions").delete().eq("id", submission.id);
      return { ok: false };
    }

    // 2b) Attach any photos uploaded during the flow. They were recorded with
    //     this draftId and submission_id null; stamp them now. Non-fatal: the
    //     review is already committed, and unstamped rows stay as reapable
    //     orphans rather than blocking a successful submission.
    if (draftIdOk) {
      // Durable stamp: a lost stamp would leave this committed review's photos
      // with submission_id null — indistinguishable from an orphan — and the
      // 24h reaper would then delete them. Retry, and if it still fails, log a
      // loud CRITICAL line so it can be reconciled before the reaper runs.
      // (Mirrors outbox-dispatch's updateRow retry discipline.)
      let stamped = false;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { error: photoErr } = await db
          .from("review_photos")
          .update({ submission_id: submission.id })
          .eq("draft_id", draftId)
          .is("submission_id", null);
        if (!photoErr) {
          stamped = true;
          break;
        }
        console.error(
          `[review] photo stamping attempt ${attempt}/3 failed:`,
          photoErr.message,
        );
      }
      if (!stamped) {
        console.error(
          `[review] CRITICAL: could not attach photos for draft ${draftId} to submission ${submission.id} — reconcile before the 24h reaper runs.`,
        );
      }
    }

    // 3) Add the email to the existing waitlist (dedupe-safe). 23505 (unique
    //    violation) = already on the list, still a success. The review is
    //    already committed, so a non-23505 waitlist error is logged but does
    //    NOT fail the request — returning {ok:false} here would invite a
    //    duplicate resubmit of a review we already saved.
    const { error: waitlistError } = await db.from("waitlist").insert({
      email,
      source: "waitlist-review",
      user_agent: h.get("user-agent"),
      referrer: h.get("referer"),
    });
    if (waitlistError && waitlistError.code !== "23505") {
      console.error(
        "[review] waitlist insert failed (non-fatal):",
        waitlistError.message,
      );
    }

    // 4) Best-effort thank-you email — dedupe on a REVIEW-scoped signal: send
    //    only for a first-time reviewer of this address (this row is the only
    //    review_submissions row for the email). Closes the "repeat submits
    //    email-bomb one address" vector WITHOUT suppressing legit confirmations
    //    for people already on the waitlist from another surface. A failure
    //    never fails the request (rows are already committed).
    const { count: reviewsForEmail } = await db
      .from("review_submissions")
      .select("id", { count: "exact", head: true })
      .eq("contact_email", email);
    if ((reviewsForEmail ?? 0) <= 1) {
      try {
        const firstName = name.split(/\s+/)[0] || name;
        await sendRentingReviewThanks(email, firstName);
      } catch (emailErr) {
        console.error("[review] thank-you email failed (non-fatal):", emailErr);
      }
    }

    return { ok: true };
  } catch (err) {
    console.error("[review] submitRentingReview failed:", err);
    return { ok: false };
  }
}
