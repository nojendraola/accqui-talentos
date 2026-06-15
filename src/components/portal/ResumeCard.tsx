// A calm, trust-building card shown at the top of the applicant portal when
// the signed-in user has a SAVED DRAFT (an application they started but have
// not submitted yet).
//
// This is purely presentational — no "use client" needed. It renders markup
// and a Next <Link> to /join/apply, which reuses the existing server-backed
// resume in FlowEngine (answers are already persisted, so the flow rehydrates
// from where they left off). We deliberately do NOT build a new flow, skip a
// step, or bypass submission/verification here.
//
// Voice: reassuring, never shaming. We only ever say the application is
// "saved" / "in progress" and invite them to "continue" / "pick up where you
// left off". The card carries no real status pill — a draft has no submitted
// status to report.
import Link from "next/link";

export interface ResumeCardProps {
  /** Furthest step the applicant reached (1..totalSteps), floored at 1. */
  furthestStep: number;
  /** Total steps in the flow (the legacyStep denominator, currently 6). */
  totalSteps: number;
  /** How many answers are saved so far. */
  answersFilled: number;
  /** Human, relative "last saved" label, e.g. "12 minutes ago". */
  lastSavedLabel: string | null;
  /** Whether a CV file has been uploaded. */
  cvUploaded: boolean;
  /** Whether the applicant's email is verified (only surfaced when true). */
  emailVerified: boolean;
}

export function ResumeCard({
  furthestStep,
  totalSteps,
  answersFilled,
  lastSavedLabel,
  cvUploaded,
  emailVerified,
}: ResumeCardProps) {
  // Clamp the progress fraction defensively so a stray step value can never
  // overflow the bar or go negative.
  const safeFurthest = Math.min(Math.max(furthestStep, 1), totalSteps);
  const pct = Math.round((safeFurthest / totalSteps) * 100);

  // Small, muted metadata bits — only render the ones we actually have.
  const metaParts: string[] = [
    `${answersFilled} ${answersFilled === 1 ? "answer" : "answers"} saved`,
  ];
  if (lastSavedLabel) metaParts.push(`Last saved ${lastSavedLabel}`);
  metaParts.push(cvUploaded ? "CV uploaded" : "CV not uploaded yet");
  if (emailVerified) metaParts.push("Email verified");

  return (
    <div
      className="play-card"
      style={{ marginBottom: "18px" }}
      aria-label="Your saved application"
    >
      <p className="play-eyebrow" style={{ marginBottom: "12px" }}>
        Your application is saved
      </p>
      <p className="play-portal__status-body">
        Pick up from where you left off. Your answers are saved securely.
      </p>

      {/* Progress bar — a simple track + fill, themed with portal colours.
          The text label gives the same information non-visually. */}
      <div style={{ marginTop: "18px" }}>
        <div
          role="progressbar"
          aria-valuenow={safeFurthest}
          aria-valuemin={1}
          aria-valuemax={totalSteps}
          aria-label={`Step ${safeFurthest} of ${totalSteps}`}
          style={{
            height: "8px",
            borderRadius: "999px",
            background: "var(--paper-2)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: "100%",
              background: "var(--blue)",
              borderRadius: "999px",
            }}
          />
        </div>
        <p
          className="play-portal__status-body"
          style={{ marginTop: "8px", fontSize: "13px" }}
        >
          Step {safeFurthest} of {totalSteps}
        </p>
      </div>

      {/* Metadata row — quiet, factual, dot-separated. */}
      <p
        className="play-portal__status-body"
        style={{
          marginTop: "10px",
          fontSize: "13px",
          color: "var(--muted)",
        }}
      >
        {metaParts.join(" · ")}
      </p>

      <div className="play-portal__actions" style={{ marginTop: "14px" }}>
        <Link
          href="/join/apply"
          className="play-portal__btn play-portal__btn--primary"
        >
          Continue application
        </Link>
      </div>

      <p
        className="play-portal__status-body"
        style={{ marginTop: "12px", fontSize: "13px", color: "var(--muted)" }}
      >
        You can review your answers before submitting.
      </p>
    </div>
  );
}
