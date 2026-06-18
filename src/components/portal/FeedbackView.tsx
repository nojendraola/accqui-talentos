// Presentational component that renders ONE candidate_feedback_reports row.
//
// Receives only the candidate-safe subset of columns (selected explicitly in
// portal/feedback/page.tsx). No internal fields (ai_summary, scorecards,
// interviewer_notes, risk_flags, feedback_summary, safety_*, approved_by, etc.)
// are passed in — this component never knows they exist.
//
// Server Component: no client interactivity needed.

// The exact candidate-safe shape this component accepts.
// Only fields the candidate is permitted to see.
export interface FeedbackReportSafe {
  id: string;
  role_applied_for: string | null;
  thank_you_message: string | null;
  what_went_well: string[];
  strengths: string[];
  improvement_areas: string[];
  role_specific_feedback: string | null;
  communication_feedback: string | null;
  suggested_next_steps: string[];
  recommended_learning_areas: string[];
  recommended_resources: string[];
  future_fit_note: string | null;
  encouragement: string | null;
  sent_at: string | null;
}

// ── helpers ──────────────────────────────────────────────────────────────────

function formatSentDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(d);
}

// ── sub-components ───────────────────────────────────────────────────────────

// A list section card. Omitted when items is empty.
function FeedbackList({
  items,
  eyebrow,
  heading,
}: {
  items: string[];
  eyebrow: string;
  heading: string;
}) {
  if (items.length === 0) return null;
  return (
    <div className="play-prose__section">
      <p className="play-prose__eyebrow">{eyebrow}</p>
      <h3>{heading}</h3>
      <ul>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

// A prose paragraph section card. Omitted when text is empty.
function FeedbackProse({
  text,
  eyebrow,
  heading,
}: {
  text: string | null | undefined;
  eyebrow: string;
  heading: string;
}) {
  if (!text?.trim()) return null;
  return (
    <div className="play-prose__section">
      <p className="play-prose__eyebrow">{eyebrow}</p>
      <h3>{heading}</h3>
      <p>{text}</p>
    </div>
  );
}

// ── main component ────────────────────────────────────────────────────────────

export function FeedbackView({ report }: { report: FeedbackReportSafe }) {
  const sentOn = formatSentDate(report.sent_at);

  // Recommended resources: render as links if they look like URLs, otherwise prose.
  const hasResources = report.recommended_resources.length > 0;

  return (
    <article
      aria-labelledby={`feedback-${report.id}-title`}
      className="play-prose"
      style={{ maxWidth: "none", padding: 0 }}
    >
      {/* ── Header ────────────────────────────────────────────────────────── */}
      <div className="play-prose__header">
        {report.role_applied_for && (
          <p className="play-prose__eyebrow">{report.role_applied_for}</p>
        )}
        <h2
          id={`feedback-${report.id}-title`}
          className="play-prose__h1"
          style={{ marginTop: 0 }}
        >
          Interview feedback.
        </h2>
        {report.thank_you_message?.trim() && (
          <p className="play-prose__lede">{report.thank_you_message}</p>
        )}
        {sentOn && (
          <p style={{ fontSize: "13px", color: "var(--muted)", margin: "8px 0 0" }}>
            Shared on {sentOn}
          </p>
        )}
      </div>

      {/* ── What went well ────────────────────────────────────────────────── */}
      <FeedbackList
        items={report.what_went_well}
        eyebrow="What went well"
        heading="What went well"
      />

      {/* ── Strengths noticed ─────────────────────────────────────────────── */}
      <FeedbackList
        items={report.strengths}
        eyebrow="Strengths noticed"
        heading="Strengths noticed"
      />

      {/* ── Areas to improve ──────────────────────────────────────────────── */}
      <FeedbackList
        items={report.improvement_areas}
        eyebrow="Areas to improve"
        heading="Areas to improve"
      />

      {/* ── Role-specific feedback ────────────────────────────────────────── */}
      <FeedbackProse
        text={report.role_specific_feedback}
        eyebrow="Role-specific feedback"
        heading="Role-specific feedback"
      />

      {/* ── Communication feedback ────────────────────────────────────────── */}
      <FeedbackProse
        text={report.communication_feedback}
        eyebrow="Communication feedback"
        heading="Communication feedback"
      />

      {/* ── Suggested next steps ──────────────────────────────────────────── */}
      <FeedbackList
        items={report.suggested_next_steps}
        eyebrow="Suggested next steps"
        heading="Suggested next steps"
      />

      {/* ── Recommended learning areas ────────────────────────────────────── */}
      <FeedbackList
        items={report.recommended_learning_areas}
        eyebrow="Recommended learning areas"
        heading="Recommended learning areas"
      />

      {/* ── Helpful resources ─────────────────────────────────────────────── */}
      {hasResources && (
        <div className="play-prose__section">
          <p className="play-prose__eyebrow">Helpful resources</p>
          <h3>Helpful resources</h3>
          <ul>
            {report.recommended_resources.map((resource, i) => {
              const isUrl = /^https?:\/\//i.test(resource.trim());
              return (
                <li key={i}>
                  {isUrl ? (
                    <a
                      href={resource}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {resource}
                    </a>
                  ) : (
                    resource
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* ── Future opportunities ──────────────────────────────────────────── */}
      <FeedbackProse
        text={report.future_fit_note}
        eyebrow="Future opportunities"
        heading="Future opportunities"
      />

      {/* ── Encouragement ─────────────────────────────────────────────────── */}
      {report.encouragement?.trim() && (
        <div className="play-prose__section">
          <p className="play-prose__eyebrow">Encouragement</p>
          <h3>Encouragement</h3>
          <blockquote>{report.encouragement}</blockquote>
        </div>
      )}
    </article>
  );
}
