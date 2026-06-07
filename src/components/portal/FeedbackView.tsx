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
  }).format(d);
}

// Section eyebrow — uppercase tracked label with a rust rule.
function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="text-[11px] font-bold uppercase tracking-[0.22em] mb-4 flex items-center gap-3"
      style={{ color: "var(--brand-rust)" }}
    >
      <span
        aria-hidden
        className="inline-block w-8 h-[2px] shrink-0"
        style={{ background: "var(--brand-rust)" }}
      />
      {children}
    </div>
  );
}

// A bulleted list rendered as an unordered list. Omitted when items is empty.
function FeedbackList({
  items,
  label,
}: {
  items: string[];
  label: string;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <ul className="flex flex-col gap-2 pl-1">
        {items.map((item, i) => (
          <li
            key={i}
            className="flex items-start gap-3 text-base leading-relaxed"
            style={{ color: "var(--brand-ink)" }}
          >
            {/* Ochre bullet */}
            <span
              aria-hidden
              className="mt-[0.45em] inline-block w-[6px] h-[6px] shrink-0"
              style={{ background: "var(--brand-ochre)" }}
            />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

// A prose paragraph section. Omitted when text is empty.
function FeedbackProse({
  text,
  label,
}: {
  text: string | null | undefined;
  label: string;
}) {
  if (!text?.trim()) return null;
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <p
        className="text-base leading-relaxed"
        style={{ color: "var(--brand-ink)" }}
      >
        {text}
      </p>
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
      className="border-2 flex flex-col gap-px"
      style={{ borderColor: "var(--brand-ink)", background: "var(--brand-ink)" }}
    >
      {/* ── Header ────────────────────────────────────────────────────────── */}
      <header
        className="p-8 md:p-10"
        style={{ background: "var(--brand-cream)" }}
      >
        {/* Role eyebrow */}
        {report.role_applied_for && (
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] mb-4 flex items-center gap-3"
            style={{ color: "var(--brand-ochre)" }}
          >
            <span
              aria-hidden
              className="inline-block w-8 h-[2px] shrink-0"
              style={{ background: "var(--brand-ochre)" }}
            />
            {report.role_applied_for}
          </div>
        )}

        <h2
          id={`feedback-${report.id}-title`}
          className="text-3xl md:text-4xl leading-[1.05] mb-4"
          style={{
            fontFamily: "var(--font-dm-serif)",
            color: "var(--brand-ink)",
          }}
        >
          Interview{" "}
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            feedback.
          </span>
        </h2>

        {/* Thank-you message */}
        {report.thank_you_message?.trim() && (
          <p
            className="text-lg leading-relaxed"
            style={{ color: "var(--brand-gray)" }}
          >
            {report.thank_you_message}
          </p>
        )}

        {sentOn && (
          <p
            className="mt-4 text-sm"
            style={{ color: "var(--brand-gray)" }}
          >
            Shared on {sentOn}
          </p>
        )}
      </header>

      {/* ── What went well + Strengths ────────────────────────────────────── */}
      {(report.what_went_well.length > 0 || report.strengths.length > 0) && (
        <section
          className="p-8 md:p-10 grid sm:grid-cols-2 gap-10"
          style={{ background: "var(--brand-paper)" }}
        >
          <FeedbackList items={report.what_went_well} label="What went well" />
          <FeedbackList items={report.strengths} label="Strengths noticed" />
        </section>
      )}

      {/* ── Areas to improve ──────────────────────────────────────────────── */}
      {report.improvement_areas.length > 0 && (
        <section
          className="p-8 md:p-10"
          style={{ background: "var(--brand-cream)" }}
        >
          <FeedbackList
            items={report.improvement_areas}
            label="Areas to grow"
          />
        </section>
      )}

      {/* ── Role-specific + Communication ─────────────────────────────────── */}
      {(report.role_specific_feedback?.trim() ||
        report.communication_feedback?.trim()) && (
        <section
          className="p-8 md:p-10 grid sm:grid-cols-2 gap-10"
          style={{ background: "var(--brand-paper-2)" }}
        >
          <FeedbackProse
            text={report.role_specific_feedback}
            label="Role-specific feedback"
          />
          <FeedbackProse
            text={report.communication_feedback}
            label="How you came across"
          />
        </section>
      )}

      {/* ── Suggested next steps ──────────────────────────────────────────── */}
      {report.suggested_next_steps.length > 0 && (
        <section
          className="p-8 md:p-10"
          style={{ background: "var(--brand-cream)" }}
        >
          <FeedbackList
            items={report.suggested_next_steps}
            label="Suggested next steps"
          />
        </section>
      )}

      {/* ── Learning + Resources ──────────────────────────────────────────── */}
      {(report.recommended_learning_areas.length > 0 || hasResources) && (
        <section
          className="p-8 md:p-10 grid sm:grid-cols-2 gap-10"
          style={{ background: "var(--brand-paper)" }}
        >
          <FeedbackList
            items={report.recommended_learning_areas}
            label="Recommended learning"
          />

          {hasResources && (
            <div>
              <Eyebrow>Helpful resources</Eyebrow>
              <ul className="flex flex-col gap-2">
                {report.recommended_resources.map((resource, i) => {
                  // If it looks like a URL, render as a link; otherwise plain text.
                  const isUrl = /^https?:\/\//i.test(resource.trim());
                  return (
                    <li
                      key={i}
                      className="flex items-start gap-3 text-base leading-relaxed"
                      style={{ color: "var(--brand-ink)" }}
                    >
                      <span
                        aria-hidden
                        className="mt-[0.45em] inline-block w-[6px] h-[6px] shrink-0"
                        style={{ background: "var(--brand-ochre)" }}
                      />
                      {isUrl ? (
                        <a
                          href={resource}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline underline-offset-4"
                          style={{ color: "var(--brand-forest)" }}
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
        </section>
      )}

      {/* ── Future fit + Encouragement ────────────────────────────────────── */}
      {(report.future_fit_note?.trim() || report.encouragement?.trim()) && (
        <section
          className="p-8 md:p-10"
          style={{
            background: "var(--brand-ink)",
            color: "var(--brand-cream)",
          }}
        >
          {report.future_fit_note?.trim() && (
            <div className="mb-6">
              <div
                className="text-[11px] font-bold uppercase tracking-[0.22em] mb-4 flex items-center gap-3"
                style={{ color: "var(--brand-ochre)" }}
              >
                <span
                  aria-hidden
                  className="inline-block w-8 h-[2px] shrink-0"
                  style={{ background: "var(--brand-ochre)" }}
                />
                Future opportunities
              </div>
              <p className="text-base leading-relaxed" style={{ color: "rgba(251,248,239,0.85)" }}>
                {report.future_fit_note}
              </p>
            </div>
          )}

          {report.encouragement?.trim() && (
            <blockquote
              className="border-l-2 pl-6 text-xl md:text-2xl leading-snug"
              style={{
                fontFamily: "var(--font-dm-serif)",
                borderColor: "var(--brand-ochre)",
              }}
            >
              <span className="italic">{report.encouragement}</span>
            </blockquote>
          )}
        </section>
      )}
    </article>
  );
}
