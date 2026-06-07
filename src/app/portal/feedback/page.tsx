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
import type { Database, Json } from "@/lib/supabase/types";
import {
  FeedbackView,
  type FeedbackReportSafe,
} from "@/components/portal/FeedbackView";

export const metadata: Metadata = {
  title: "Your interview feedback",
  description:
    "Read the personalised feedback from your Accqui interview — what went well, where to grow, and what comes next.",
};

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
      <main className="flex-1 px-6 py-24 md:py-32 max-w-2xl mx-auto w-full">
        <div
          className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-8"
          style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
        >
          Interview feedback
        </div>
        <h1
          className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-8"
          style={{
            fontFamily: "var(--font-dm-serif)",
            color: "var(--brand-ink)",
          }}
        >
          Your feedback,
          <br />
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            waiting for you.
          </span>
        </h1>
        <p
          className="text-lg leading-relaxed mb-10"
          style={{ color: "var(--brand-ink)" }}
        >
          You&apos;ll need to sign in to read your interview feedback. Head back
          to the portal and enter the email you applied with — we&apos;ll send
          you a magic link straight away.
        </p>
        <Link
          href="/portal"
          className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors hover:bg-[var(--brand-rust)]"
          style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
        >
          Go to your portal →
        </Link>
      </main>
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
    <main className="flex-1 px-6 py-20 md:py-28 max-w-3xl mx-auto w-full">
      {/* ── Page header ─────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-4 mb-12 flex-wrap">
        <div>
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
            style={{ color: "var(--brand-gray)" }}
          >
            Signed in as {user.email}
          </div>
          <h1
            className="text-4xl md:text-6xl leading-[0.95] tracking-tight"
            style={{
              fontFamily: "var(--font-dm-serif)",
              color: "var(--brand-ink)",
            }}
          >
            Your interview{" "}
            <span className="italic" style={{ color: "var(--brand-rust)" }}>
              feedback.
            </span>
          </h1>
        </div>
        <Link
          href="/portal"
          className="px-5 py-3 text-[11px] font-bold uppercase tracking-[0.16em] border-2 transition-colors hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)]"
          style={{ borderColor: "var(--brand-ink)", color: "var(--brand-ink)" }}
        >
          ← Back to portal
        </Link>
      </div>

      {/* ── Reports list or empty state ─────────────────────────────────── */}
      {reports.length === 0 ? (
        <div
          className="border-2 p-8 md:p-10"
          style={{
            borderColor: "var(--brand-ink)",
            background: "var(--brand-cream)",
          }}
        >
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
            style={{ color: "var(--brand-rust)" }}
          >
            <span
              aria-hidden
              className="inline-block w-8 h-[2px]"
              style={{ background: "var(--brand-rust)" }}
            />
            Nothing here yet
          </div>
          <h2
            className="text-2xl md:text-3xl mb-4"
            style={{
              fontFamily: "var(--font-dm-serif)",
              color: "var(--brand-ink)",
            }}
          >
            No interview feedback has been shared yet.
          </h2>
          <p
            className="text-base leading-relaxed"
            style={{ color: "var(--brand-gray)" }}
          >
            When we&apos;ve had your interview and prepared your feedback,
            it&apos;ll appear here. We take care to make it thoughtful — it
            won&apos;t be long.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          {reports.map((report) => (
            <FeedbackView key={report.id} report={report} />
          ))}
        </div>
      )}

      {/* ── Footer note ─────────────────────────────────────────────────── */}
      <p
        className="mt-12 text-sm leading-relaxed"
        style={{ color: "var(--brand-gray)" }}
      >
        Questions about your feedback?{" "}
        <a
          href="mailto:hello@accqui.com"
          className="underline underline-offset-4 font-semibold"
          style={{ color: "var(--brand-ink)" }}
        >
          Write to us
        </a>
        .
      </p>
    </main>
  );
}
