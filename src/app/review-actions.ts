"use server";

// Public renting-review server action. Writes with the service-role client on
// the server: one review_submissions row + N per-entity reviews rows, then the
// email onto the existing waitlist table (dedupe-safe), then a best-effort
// thank-you email. Mirrors joinWaitlistAction's shape and error handling.
import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendRentingReviewThanks } from "@/lib/email/resend";

// Pragmatic shape check, not full RFC 5322 — matches waitlist-actions.ts.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Entity = { name: string; rating: number; text: string };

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
    stillLiving: boolean;
  };
  area: { name: string; rating: number; text: string };
  overall: { title: string; rating: number };
  isStudent: boolean;
  university: string | null;
  name: string;
  email: string;
  consentGiveaway: boolean;
  consentPublic: boolean;
};

export async function submitRentingReview(
  payload: ReviewPayload,
): Promise<{ ok: boolean }> {
  try {
    const email = String(payload.email ?? "").trim().toLowerCase();
    if (email.length > 320 || !EMAIL_RE.test(email)) {
      return { ok: false };
    }

    const name = String(payload.name ?? "").trim();
    const property = payload.property;
    const propertyPostcode =
      String(property?.postcode ?? "").trim().toUpperCase() || null;
    const propertyArea = String(property?.area ?? "").trim() || null;

    const h = await headers();
    const db = supabaseAdmin();

    // 1) Top-level submission. Select the id back — the reviews rows fan out
    //    from it.
    const { data: submission, error: submissionError } = await db
      .from("review_submissions")
      .insert({
        reviewing_who: payload.reviewingWho,
        frustration: String(payload.frustration ?? "").trim() || null,
        property_address: String(property?.address ?? "").trim() || null,
        property_postcode: propertyPostcode,
        property_area: propertyArea,
        still_living: property?.stillLiving ?? null,
        is_student: payload.isStudent ?? null,
        university: payload.isStudent
          ? String(payload.university ?? "").trim() || null
          : null,
        contact_name: name || null,
        contact_email: email,
        overall_title: String(payload.overall?.title ?? "").trim() || null,
        overall_rating: payload.overall?.rating ?? null,
        consent_giveaway: payload.consentGiveaway ?? null,
        consent_public: payload.consentPublic ?? null,
        source: "waitlist-review",
        referrer: h.get("referer"),
        user_agent: h.get("user-agent"),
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
      postcode: string | null;
      area: string | null;
    }> = [];

    if (payload.landlord) {
      rows.push({
        submission_id: submission.id,
        kind: "landlord",
        subject_name: String(payload.landlord.name ?? "").trim() || null,
        rating: payload.landlord.rating,
        body: String(payload.landlord.text ?? "").trim(),
        postcode: propertyPostcode,
        area: propertyArea,
      });
    }

    if (payload.agent) {
      rows.push({
        submission_id: submission.id,
        kind: "agent",
        subject_name: String(payload.agent.name ?? "").trim() || null,
        rating: payload.agent.rating,
        body: String(payload.agent.text ?? "").trim(),
        postcode: propertyPostcode,
        area: propertyArea,
      });
    }

    rows.push({
      submission_id: submission.id,
      kind: "property",
      subject_name: null,
      rating: property.rating,
      body: String(property.text ?? "").trim(),
      postcode: propertyPostcode,
      area: propertyArea,
    });

    rows.push({
      submission_id: submission.id,
      kind: "area",
      subject_name: null,
      rating: payload.area.rating,
      body: String(payload.area.text ?? "").trim(),
      postcode: propertyPostcode,
      area: String(payload.area.name ?? "").trim() || propertyArea,
    });

    const { error: reviewsError } = await db.from("reviews").insert(rows);
    if (reviewsError) {
      console.error("[review] reviews insert failed:", reviewsError.message);
      return { ok: false };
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

    // 4) Best-effort thank-you email. A failure must never fail the request —
    //    the rows are already committed.
    try {
      const firstName = name.split(/\s+/)[0] || name;
      await sendRentingReviewThanks(email, firstName);
    } catch (emailErr) {
      console.error("[review] thank-you email failed (non-fatal):", emailErr);
    }

    return { ok: true };
  } catch (err) {
    console.error("[review] submitRentingReview failed:", err);
    return { ok: false };
  }
}
