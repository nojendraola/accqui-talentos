"use client";

// CandidateFeedbackEditor — admin UI for the candidate feedback lifecycle.
// State machine (server-enforced): draft → generated → edited → (safety checked)
// → approved → sent → archived. Approve + Send are restricted to super_admin.
//
// Fetch pattern mirrors RunAiReviewButton: useTransition + router.refresh().
// NEVER call setState directly inside a useEffect (react-hooks/set-state-in-effect
// rule is strict) — all state transitions are driven from event handlers.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Database } from "@/lib/supabase/types";
import { coerceJsonbArray } from "./types";
import { FeedbackSafetyCheckPanel } from "./FeedbackSafetyCheckPanel";
import { FeedbackPreview } from "./FeedbackPreview";

type FeedbackRow = Database["public"]["Tables"]["candidate_feedback_reports"]["Row"];

export interface CandidateFeedbackEditorProps {
  interviewId: string;
  applicantId: string;
  feedbackReport: FeedbackRow | null;
  isSuperAdmin: boolean;
  eligible: boolean;
  consentGiven: boolean;
}

// ----- small presentational helpers ----------------------------------------

function StatusBadge({ label, variant }: { label: string; variant: "navy" | "gold" | "green" | "amber" | "red" | "gray" }) {
  const map: Record<string, string> = {
    navy: "bg-[var(--brand-navy)]/10 text-[var(--brand-navy)] ring-[var(--brand-navy)]/20",
    gold: "bg-[var(--brand-gold)]/10 text-[var(--brand-navy)] ring-[var(--brand-gold)]/30",
    green: "bg-green-50 text-green-800 ring-green-200",
    amber: "bg-amber-50 text-amber-800 ring-amber-200",
    red: "bg-red-50 text-red-800 ring-red-200",
    gray: "bg-[var(--brand-cream-admin)] text-[var(--brand-gray-admin)] ring-[var(--border)]",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${map[variant]}`}>
      {label}
    </span>
  );
}

function feedbackStatusBadge(status: string): React.ReactElement {
  const map: Record<string, { label: string; variant: "navy" | "gold" | "green" | "amber" | "red" | "gray" }> = {
    draft:     { label: "Draft",     variant: "gray"  },
    generated: { label: "Generated", variant: "gold"  },
    edited:    { label: "Edited",    variant: "navy"  },
    approved:  { label: "Approved",  variant: "green" },
    sent:      { label: "Sent",      variant: "green" },
    archived:  { label: "Archived",  variant: "gray"  },
    blocked:   { label: "Blocked",   variant: "red"   },
  };
  const cfg = map[status] ?? { label: status, variant: "gray" as const };
  return <StatusBadge label={cfg.label} variant={cfg.variant} />;
}

function safetyStatusBadge(status: string): React.ReactElement {
  const map: Record<string, { label: string; variant: "navy" | "gold" | "green" | "amber" | "red" | "gray" }> = {
    not_checked:  { label: "Not checked",  variant: "gray"  },
    passed:       { label: "Passed",       variant: "green" },
    failed:       { label: "Failed",       variant: "red"   },
    needs_review: { label: "Needs review", variant: "amber" },
  };
  const cfg = map[status] ?? { label: status, variant: "gray" as const };
  return <StatusBadge label={cfg.label} variant={cfg.variant} />;
}

// ----- textarea for list fields (one item per line) -------------------------

function ListTextarea({
  id,
  label,
  value,
  onChange,
  disabled,
  rows = 3,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  rows?: number;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]"
      >
        {label}
        <span className="ml-1 normal-case tracking-normal font-normal">(one per line)</span>
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60 resize-y"
      />
    </div>
  );
}

function ProseTextarea({
  id,
  label,
  value,
  onChange,
  disabled,
  rows = 3,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  rows?: number;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]"
      >
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60 resize-y"
      />
    </div>
  );
}

// ----- helpers ----------------------------------------------------------------

function stringsToTextarea(arr: string[]): string {
  return arr.join("\n");
}

function textareaToStrings(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

type MessageState = { kind: "ok" | "error"; text: string } | null;

// ----- safety check result shape (mirrors route contract) -------------------
interface SafetyCheckResult {
  safety_status: string;
  issues: string[];
  flagged_phrases: string[];
  suggested_rewrites: string[];
}

// ----- main component --------------------------------------------------------

export function CandidateFeedbackEditor({
  interviewId,
  feedbackReport,
  isSuperAdmin,
  eligible,
  consentGiven,
}: CandidateFeedbackEditorProps) {
  const router = useRouter();

  // separate transitions for different async operations
  const [isGenerating, startGenerateTransition] = useTransition();
  const [isSaving, startSaveTransition] = useTransition();
  const [isCheckingSafety, startSafetyTransition] = useTransition();
  const [isApproving, startApproveTransition] = useTransition();
  const [isSending, startSendTransition] = useTransition();
  const [isArchiving, startArchiveTransition] = useTransition();

  const [message, setMessage] = useState<MessageState>(null);

  // safety check results (updated locally after running the check, cleared on save)
  const [safetyResult, setSafetyResult] = useState<SafetyCheckResult | null>(null);

  // editable field state — initialised from the report; updated on each keystroke
  const [feedbackSummary, setFeedbackSummary] = useState(feedbackReport?.feedback_summary ?? "");
  const [thankYouMessage, setThankYouMessage] = useState(feedbackReport?.thank_you_message ?? "");
  const [whatWentWell, setWhatWentWell] = useState(
    stringsToTextarea(coerceJsonbArray(feedbackReport?.what_went_well)),
  );
  const [strengths, setStrengths] = useState(
    stringsToTextarea(coerceJsonbArray(feedbackReport?.strengths)),
  );
  const [improvementAreas, setImprovementAreas] = useState(
    stringsToTextarea(coerceJsonbArray(feedbackReport?.improvement_areas)),
  );
  const [roleSpecificFeedback, setRoleSpecificFeedback] = useState(
    feedbackReport?.role_specific_feedback ?? "",
  );
  const [communicationFeedback, setCommunicationFeedback] = useState(
    feedbackReport?.communication_feedback ?? "",
  );
  const [suggestedNextSteps, setSuggestedNextSteps] = useState(
    stringsToTextarea(coerceJsonbArray(feedbackReport?.suggested_next_steps)),
  );
  const [recommendedLearningAreas, setRecommendedLearningAreas] = useState(
    stringsToTextarea(coerceJsonbArray(feedbackReport?.recommended_learning_areas)),
  );
  const [recommendedResources, setRecommendedResources] = useState(
    stringsToTextarea(coerceJsonbArray(feedbackReport?.recommended_resources)),
  );
  const [futureFitNote, setFutureFitNote] = useState(feedbackReport?.future_fit_note ?? "");
  const [encouragement, setEncouragement] = useState(feedbackReport?.encouragement ?? "");
  const [emailVersion, setEmailVersion] = useState(feedbackReport?.email_version ?? "");

  // ── not eligible ───────────────────────────────────────────────────────────
  if (!eligible) {
    return (
      <p className="text-sm leading-relaxed text-[var(--brand-gray-admin)]">
        Set the decision to &ldquo;Not selected&rdquo; or &ldquo;Reject&rdquo; to generate candidate feedback.
      </p>
    );
  }

  // ── shared button style helpers ────────────────────────────────────────────
  const primaryBtn =
    "cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45";
  const secondaryBtn =
    "cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45";
  const goldBtn =
    "cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-gold)]/60 bg-[var(--brand-gold)]/10 px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-gold)]/20 disabled:cursor-not-allowed disabled:opacity-45";
  const dangerBtn =
    "cursor-pointer rounded-[var(--radius-md)] border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-800 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45";

  const anyBusy = isGenerating || isSaving || isCheckingSafety || isApproving || isSending || isArchiving;

  // ── generate feedback ──────────────────────────────────────────────────────
  function handleGenerate() {
    setMessage(null);
    startGenerateTransition(async () => {
      try {
        const res = await fetch(
          `/api/admin/interviews/${interviewId}/generate-feedback`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
        );
        if (res.status === 503) {
          setMessage({ kind: "error", text: "AI isn't configured yet." });
          return;
        }
        if (res.status === 403) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({
            kind: "error",
            text: data.error ?? (!consentGiven
              ? "The candidate hasn't consented to feedback processing."
              : "You don't have permission to generate feedback."),
          });
          return;
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({ kind: "error", text: data.error ?? `Request failed (${res.status}).` });
          return;
        }
        setMessage({ kind: "ok", text: "Feedback generated. Refreshing…" });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // ── no report yet ──────────────────────────────────────────────────────────
  if (!feedbackReport) {
    return (
      <div className="space-y-3">
        {!consentGiven && (
          <p className="rounded-[var(--radius-md)] bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">
            The candidate has not consented to feedback processing. You can still generate a draft, but it cannot be sent until consent is recorded on the interview.
          </p>
        )}
        <button
          type="button"
          onClick={handleGenerate}
          disabled={anyBusy}
          className={primaryBtn}
        >
          {isGenerating ? "Generating…" : "Generate candidate feedback"}
        </button>
        {message && (
          <p
            aria-live="polite"
            role="status"
            className={message.kind === "error" ? "text-xs text-[#8A2C2C]" : "text-xs text-[var(--brand-gray-admin)]"}
          >
            {message.text}
          </p>
        )}
      </div>
    );
  }

  // ── report exists — editor ─────────────────────────────────────────────────

  const reportId = feedbackReport.id;
  const currentSafetyStatus = safetyResult?.safety_status ?? feedbackReport.safety_status;
  const currentFeedbackStatus = feedbackReport.feedback_status;

  // save draft
  function handleSaveDraft() {
    setMessage(null);
    setSafetyResult(null); // editing resets the in-memory safety result
    startSaveTransition(async () => {
      try {
        const res = await fetch(`/api/admin/feedback/${reportId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            feedback_summary: feedbackSummary,
            thank_you_message: thankYouMessage,
            what_went_well: textareaToStrings(whatWentWell),
            strengths: textareaToStrings(strengths),
            improvement_areas: textareaToStrings(improvementAreas),
            role_specific_feedback: roleSpecificFeedback,
            communication_feedback: communicationFeedback,
            suggested_next_steps: textareaToStrings(suggestedNextSteps),
            recommended_learning_areas: textareaToStrings(recommendedLearningAreas),
            recommended_resources: textareaToStrings(recommendedResources),
            future_fit_note: futureFitNote,
            encouragement,
            email_version: emailVersion,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({ kind: "error", text: data.error ?? `Save failed (${res.status}).` });
          return;
        }
        setMessage({ kind: "ok", text: "Draft saved." });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // run safety check
  function handleSafetyCheck() {
    setMessage(null);
    startSafetyTransition(async () => {
      try {
        const res = await fetch(`/api/admin/feedback/${reportId}/safety-check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({ kind: "error", text: data.error ?? `Safety check failed (${res.status}).` });
          return;
        }
        const data = await res.json() as SafetyCheckResult & { ok: boolean };
        setSafetyResult({
          safety_status: data.safety_status,
          issues: data.issues ?? [],
          flagged_phrases: data.flagged_phrases ?? [],
          suggested_rewrites: data.suggested_rewrites ?? [],
        });
        setMessage({ kind: "ok", text: "Safety check complete." });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // approve
  function handleApprove() {
    setMessage(null);
    startApproveTransition(async () => {
      try {
        const res = await fetch(`/api/admin/feedback/${reportId}/approve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({ kind: "error", text: data.error ?? `Approval failed (${res.status}).` });
          return;
        }
        setMessage({ kind: "ok", text: "Feedback approved." });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // send
  function handleSend() {
    setMessage(null);
    startSendTransition(async () => {
      try {
        const res = await fetch(`/api/admin/feedback/${reportId}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({ kind: "error", text: data.error ?? `Send failed (${res.status}).` });
          return;
        }
        setMessage({ kind: "ok", text: "Feedback sent to the candidate." });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // archive
  function handleArchive() {
    setMessage(null);
    startArchiveTransition(async () => {
      try {
        const res = await fetch(`/api/admin/feedback/${reportId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ feedback_status: "archived" }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string };
          setMessage({ kind: "error", text: data.error ?? `Archive failed (${res.status}).` });
          return;
        }
        setMessage({ kind: "ok", text: "Feedback archived." });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  const canEdit = !["approved", "sent", "archived"].includes(currentFeedbackStatus);
  const canApprove = isSuperAdmin && currentSafetyStatus === "passed";
  const canSend = isSuperAdmin && currentFeedbackStatus === "approved";

  return (
    <div className="space-y-5">

      {/* Status badges */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[var(--brand-gray-admin)]">Status:</span>
        {feedbackStatusBadge(currentFeedbackStatus)}
        <span className="text-xs text-[var(--brand-gray-admin)]">Safety:</span>
        {safetyStatusBadge(currentSafetyStatus)}
      </div>

      {/* Non-negotiable editorial warnings */}
      <div className="space-y-2">
        <p className="rounded-[var(--radius-md)] bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200">
          Review carefully before sending. Candidate feedback should be fair, useful, and non-discriminatory.
        </p>
        <p className="rounded-[var(--radius-md)] bg-[var(--brand-cream-admin)] px-3 py-2.5 text-xs leading-relaxed text-[var(--brand-gray-admin)] ring-1 ring-inset ring-[var(--border)]">
          Do not include internal scores, private notes, risk flags, or comparisons with other candidates.
        </p>
      </div>

      {/* Super-admin note */}
      {!isSuperAdmin && (
        <p className="text-xs text-[var(--brand-gray-admin)]">
          Only a Founder / Super Admin can approve and send feedback.
        </p>
      )}

      {/* Editable fields */}
      <fieldset disabled={!canEdit || anyBusy} className="space-y-4">
        <legend className="sr-only">Edit candidate feedback</legend>

        <ProseTextarea
          id="fb-summary"
          label="Feedback summary"
          value={feedbackSummary}
          onChange={setFeedbackSummary}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ProseTextarea
          id="fb-thankyou"
          label="Thank-you message"
          value={thankYouMessage}
          onChange={setThankYouMessage}
          disabled={!canEdit || anyBusy}
          rows={2}
        />
        <ListTextarea
          id="fb-what-went-well"
          label="What went well"
          value={whatWentWell}
          onChange={setWhatWentWell}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ListTextarea
          id="fb-strengths"
          label="Strengths"
          value={strengths}
          onChange={setStrengths}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ListTextarea
          id="fb-improvement-areas"
          label="Areas to improve"
          value={improvementAreas}
          onChange={setImprovementAreas}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ProseTextarea
          id="fb-role-specific"
          label="Role-specific feedback"
          value={roleSpecificFeedback}
          onChange={setRoleSpecificFeedback}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ProseTextarea
          id="fb-communication"
          label="Communication feedback"
          value={communicationFeedback}
          onChange={setCommunicationFeedback}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ListTextarea
          id="fb-next-steps"
          label="Suggested next steps"
          value={suggestedNextSteps}
          onChange={setSuggestedNextSteps}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ListTextarea
          id="fb-learning-areas"
          label="Recommended learning areas"
          value={recommendedLearningAreas}
          onChange={setRecommendedLearningAreas}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ListTextarea
          id="fb-resources"
          label="Recommended resources"
          value={recommendedResources}
          onChange={setRecommendedResources}
          disabled={!canEdit || anyBusy}
          rows={3}
        />
        <ProseTextarea
          id="fb-future-fit"
          label="Future-fit note"
          value={futureFitNote}
          onChange={setFutureFitNote}
          disabled={!canEdit || anyBusy}
          rows={2}
        />
        <ProseTextarea
          id="fb-encouragement"
          label="Encouragement"
          value={encouragement}
          onChange={setEncouragement}
          disabled={!canEdit || anyBusy}
          rows={2}
        />
        <ProseTextarea
          id="fb-email-version"
          label="Email preview (email version)"
          value={emailVersion}
          onChange={setEmailVersion}
          disabled={!canEdit || anyBusy}
          rows={8}
        />
      </fieldset>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Regenerate */}
        <button
          type="button"
          onClick={handleGenerate}
          disabled={anyBusy}
          className={secondaryBtn}
          title="Regenerate from scratch — this will overwrite the current draft"
        >
          {isGenerating ? "Regenerating…" : "Regenerate"}
        </button>

        {/* Save draft */}
        {canEdit && (
          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={anyBusy}
            className={primaryBtn}
          >
            {isSaving ? "Saving…" : "Save draft"}
          </button>
        )}

        {/* Run safety check */}
        <button
          type="button"
          onClick={handleSafetyCheck}
          disabled={anyBusy}
          className={goldBtn}
        >
          {isCheckingSafety ? "Checking…" : "Run safety check"}
        </button>

        {/* Approve — super_admin only */}
        {isSuperAdmin && (
          <button
            type="button"
            onClick={handleApprove}
            disabled={anyBusy || !canApprove}
            aria-disabled={!canApprove}
            title={
              currentSafetyStatus !== "passed"
                ? "Safety check must pass before approval"
                : "Approve this feedback for sending"
            }
            className={primaryBtn}
          >
            {isApproving ? "Approving…" : "Approve"}
          </button>
        )}

        {/* Send — super_admin only */}
        {isSuperAdmin && (
          <button
            type="button"
            onClick={handleSend}
            disabled={anyBusy || !canSend}
            aria-disabled={!canSend}
            title={
              currentFeedbackStatus !== "approved"
                ? "Feedback must be approved before sending"
                : "Send to the candidate"
            }
            className={canSend ? primaryBtn : secondaryBtn}
          >
            {isSending ? "Sending…" : "Send to candidate"}
          </button>
        )}

        {/* Archive */}
        {!["archived", "sent"].includes(currentFeedbackStatus) && (
          <button
            type="button"
            onClick={handleArchive}
            disabled={anyBusy}
            className={dangerBtn}
          >
            {isArchiving ? "Archiving…" : "Archive"}
          </button>
        )}
      </div>

      {/* Message */}
      {message && (
        <p
          aria-live="polite"
          role="status"
          className={
            message.kind === "error"
              ? "text-xs text-[#8A2C2C]"
              : "text-xs text-[var(--brand-gray-admin)]"
          }
        >
          {message.text}
        </p>
      )}

      {/* Safety check results panel */}
      {safetyResult && (
        <FeedbackSafetyCheckPanel
          safetyStatus={safetyResult.safety_status}
          issues={safetyResult.issues}
          flaggedPhrases={safetyResult.flagged_phrases}
          suggestedRewrites={safetyResult.suggested_rewrites}
        />
      )}

      {/* Show persisted safety results if no fresh in-memory result */}
      {!safetyResult &&
        feedbackReport.safety_status !== "not_checked" && (
          <FeedbackSafetyCheckPanel
            safetyStatus={feedbackReport.safety_status}
            issues={coerceJsonbArray(feedbackReport.safety_issues)}
            flaggedPhrases={coerceJsonbArray(feedbackReport.flagged_phrases)}
            suggestedRewrites={[]}
          />
        )}

      {/* Candidate-facing preview */}
      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
          Candidate preview
        </p>
        <FeedbackPreview
          report={{
            ...feedbackReport,
            feedback_summary: feedbackSummary,
            thank_you_message: thankYouMessage,
            what_went_well: textareaToStrings(whatWentWell),
            strengths: textareaToStrings(strengths),
            improvement_areas: textareaToStrings(improvementAreas),
            suggested_next_steps: textareaToStrings(suggestedNextSteps),
            recommended_learning_areas: textareaToStrings(recommendedLearningAreas),
            future_fit_note: futureFitNote,
            encouragement,
          }}
        />
      </div>
    </div>
  );
}
