// Candidate-facing feedback page. Signed-in applicants see their sent
// interview feedback reports. Signed-out visitors are directed to sign in.
//
// Server Component (Next 15 default). Session is read via the cookie-backed
// supabaseServer client — this is what makes the page dynamic (ƒ in build
// output, which is expected and correct).
//
// SECURITY: Only columns on the candidate-safe allowlist are selected.
//           RLS is the hard boundary; the applicant_id + feedback_status
//           filters are belt-and-braces. Internal fields (ai_summary,
//           feedback_summary, safety_*, scorecards, interviewer_notes,
//           risk_flags, approved_by, etc.) are never fetched.

import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { buildMetadata } from "@/lib/seo";
import type { Database, Json } from "@/lib/supabase/types";
import {
  FeedbackView,
  type FeedbackReportSafe,
} from "@/components/portal/FeedbackView";

export const metadata: Metadata = buildMetadata({
  title: "Your interview feedback",
  description:
    "Read the personalised feedback from your Accqui interview — what went well, where to grow, and what comes next.",
  path: "/portal/feedback",
});

// Force dynamic: this page reads cookies/session and must never be statically
// cached. Next 15 infers this automatically when cookies() is awaited inside
// supabaseServer(), but we declare it explicitly for clarity.
export const dynamic = "force-dynamic";

// ── helpers ───────────────────────────────────────────────────────────────────

// Coerce a jsonb column (Json | null from the DB types) to string[] defensively.
// The AI can return a JSON array or sometimes a single string; we handle both.
function toStringArray(value: Json | null | undefined): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value
      .map((v) => (typeof v === "string" ? v.trim() : String(v).trim()))
      .filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

// ── page ─────────────────────────────────────────────────────────────────────

export default async function FeedbackPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── Signed out ────────────────────────────────────────────────────────────
  if (!user) {
    return (
      <div className="dsgn-play">
        <a href="#main" className="play-skip">Skip to content</a>
        <main id="main" className="play-portal">
          <div className="play-portal__container">
            <div className="play-portal__topbar">
              <span className="play-portal__brand">
                accqui<span className="play-portal__brand-dot">.</span>
                <span className="play-portal__brand-sub">Your interview feedback</span>
              </span>
            </div>

            <div className="play-portal__signin">
              <span className="play-portal__signin-kicker">Interview feedback</span>
              <h1 className="play-portal__signin-h1">
                Your feedback,
                <br />
                waiting for you.
              </h1>
              <p className="play-portal__signin-lede">
                You&apos;ll need to sign in to read your interview feedback. Head back
                to the portal and enter the email you applied with — we&apos;ll send
                you a magic link straight away.
              </p>
              <div className="play-portal__actions" style={{ justifyContent: "center" }}>
                <Link href="/portal" className="play-portal__btn play-portal__btn--primary">
                  Go to your portal →
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ── Signed in: find this person's applicant rows ──────────────────────────
  // Same belt-and-braces pattern as portal/page.tsx: match on user_id OR email
  // to catch rows created before the magic-link sign-in.
  const email = user.email ?? "";
  const orFilters = email
    ? `user_id.eq.${user.id},email.eq.${email}`
    : `user_id.eq.${user.id}`;

  const { data: applicants } = await supabase
    .from("applicants")
    .select("id, email, user_id")
    .or(orFilters);

  const applicantIds = (applicants ?? []).map((a) => a.id);

  // ── Load SENT feedback — candidate-safe columns only ─────────────────────
  //
  // Columns explicitly NOT selected (they stay server/admin-only):
  //   feedback_summary, safety_status, safety_issues, flagged_phrases,
  //   generated_by_ai, generated_at, approved_at, approved_by,
  //   edited_at, edited_by, sent_by, email_version, interview_id,
  //   updated_at, created_at
  //
  // Columns selected (the candidate-safe allowlist):
  //   id, applicant_id, role_applied_for, thank_you_message,
  //   what_went_well, strengths, improvement_areas, role_specific_feedback,
  //   communication_feedback, suggested_next_steps, recommended_learning_areas,
  //   recommended_resources, future_fit_note, encouragement, sent_at
  //
  // Candidate-safe column list as a literal string so Supabase's TypeScript
  // overloads can infer the shape. The columns chosen here are the ONLY ones
  // that are safe to show a candidate — every internal/admin field is omitted.
  const SAFE_COLUMNS =
    "id, applicant_id, role_applied_for, thank_you_message, what_went_well, strengths, improvement_areas, role_specific_feedback, communication_feedback, suggested_next_steps, recommended_learning_areas, recommended_resources, future_fit_note, encouragement, sent_at" as const;

  type RawRow = Database["public"]["Tables"]["candidate_feedback_reports"]["Row"];
  // The runtime select string is a literal above; the cast below is safe because
  // we explicitly control exactly which columns are fetched.
  type SafeRawRow = Pick<
    RawRow,
    | "id"
    | "applicant_id"
    | "role_applied_for"
    | "thank_you_message"
    | "what_went_well"
    | "strengths"
    | "improvement_areas"
    | "role_specific_feedback"
    | "communication_feedback"
    | "suggested_next_steps"
    | "recommended_learning_areas"
    | "recommended_resources"
    | "future_fit_note"
    | "encouragement"
    | "sent_at"
  >;

  const { data: rawReports } =
    applicantIds.length > 0
      ? await (
          supabase
            .from("candidate_feedback_reports")
            .select(SAFE_COLUMNS)
            .in("applicant_id", applicantIds)
            .eq("feedback_status", "sent")
            .order("sent_at", { ascending: false }) as unknown as Promise<{
              data: SafeRawRow[] | null;
            }>
        )
      : { data: null as SafeRawRow[] | null };

  // Coerce raw DB rows into the typed safe shape, normalising jsonb arrays.
  const reports: FeedbackReportSafe[] = (rawReports ?? []).map((r) => ({
    id: r.id,
    role_applied_for: r.role_applied_for,
    thank_you_message: r.thank_you_message,
    what_went_well: toStringArray(r.what_went_well),
    strengths: toStringArray(r.strengths),
    improvement_areas: toStringArray(r.improvement_areas),
    role_specific_feedback: r.role_specific_feedback,
    communication_feedback: r.communication_feedback,
    suggested_next_steps: toStringArray(r.suggested_next_steps),
    recommended_learning_areas: toStringArray(r.recommended_learning_areas),
    recommended_resources: toStringArray(r.recommended_resources),
    future_fit_note: r.future_fit_note,
    encouragement: r.encouragement,
    sent_at: r.sent_at,
  }));

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-portal">
        <div className="play-portal__container">

          {/* ── Top bar ──────────────────────────────────────────────────── */}
          <div className="play-portal__topbar">
            <span className="play-portal__brand">
              accqui<span className="play-portal__brand-dot">.</span>
              <span className="play-portal__brand-sub">Your interview feedback</span>
            </span>
            <Link href="/portal" className="play-portal__btn">
              ← Back to portal
            </Link>
          </div>

          {/* ── Hero ─────────────────────────────────────────────────────── */}
          <div className="play-portal__hero">
            <div className="play-portal__greeting">
              Signed in as {user.email}
            </div>
            <h1 className="play-portal__h1">
              Your interview feedback.
            </h1>
          </div>

          {/* ── Reports list or empty state ──────────────────────────────── */}
          {reports.length === 0 ? (
            <div className="play-portal__empty">
              <p className="play-prose__eyebrow" style={{ justifyContent: "center" }}>
                Nothing here yet
              </p>
              <h2 style={{ fontSize: "clamp(22px, 3vw, 28px)", fontWeight: 800, marginBottom: "12px", color: "var(--ink)", letterSpacing: "-0.02em" }}>
                No interview feedback has been shared yet.
              </h2>
              <p className="play-portal__status-body">
                When we&apos;ve had your interview and prepared your feedback,
                it&apos;ll appear here. We take care to make it thoughtful — it
                won&apos;t be long.
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "clamp(24px, 4vw, 40px)" }}>
              {reports.map((report) => (
                <FeedbackView key={report.id} report={report} />
              ))}
            </div>
          )}

          {/* ── Footer ───────────────────────────────────────────────────── */}
          <div className="play-portal__foot">
            <span>
              Questions about your feedback?{" "}
              <a href="mailto:hello@accqui.com">
                Write to us
              </a>
              .
            </span>
          </div>

        </div>
      </main>
    </div>
  );
}
