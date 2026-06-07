// FeedbackPreview — presentational, server-safe.
// Renders a clean candidate's-eye view of the feedback they will receive.
// NEVER render internal fields (scores, risk flags, admin notes, AI attribution).

import type { Database } from "@/lib/supabase/types";
import { coerceJsonbArray } from "./types";

type FeedbackRow = Database["public"]["Tables"]["candidate_feedback_reports"]["Row"];

interface FeedbackPreviewProps {
  report: FeedbackRow;
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-t border-[var(--border)] pt-4 first:border-t-0 first:pt-0">
      <h5 className="mb-2 text-xs font-semibold uppercase tracking-[0.1em] text-[var(--brand-navy)]">
        {title}
      </h5>
      {children}
    </div>
  );
}

function BulletList({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="list-inside list-disc space-y-1 text-sm leading-relaxed text-[var(--brand-gray-admin)]">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

export function FeedbackPreview({ report }: FeedbackPreviewProps) {
  const whatWentWell = coerceJsonbArray(report.what_went_well);
  const strengths = coerceJsonbArray(report.strengths);
  const improvementAreas = coerceJsonbArray(report.improvement_areas);
  const suggestedNextSteps = coerceJsonbArray(report.suggested_next_steps);
  const recommendedLearningAreas = coerceJsonbArray(report.recommended_learning_areas);

  return (
    <div
      className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/40 p-5 space-y-4"
      aria-label="Candidate-facing preview"
    >
      <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-[var(--brand-gold)]">
        Preview — what the candidate will see
      </p>

      {/* Thank-you */}
      {report.thank_you_message && (
        <Section title="Thank you">
          <p className="text-sm leading-relaxed text-[var(--brand-gray-admin)]">
            {report.thank_you_message}
          </p>
        </Section>
      )}

      {/* Feedback summary */}
      {report.feedback_summary && (
        <Section title="Summary">
          <p className="text-sm leading-relaxed text-[var(--brand-gray-admin)]">
            {report.feedback_summary}
          </p>
        </Section>
      )}

      {/* What went well */}
      {whatWentWell.length > 0 && (
        <Section title="What went well">
          <BulletList items={whatWentWell} />
        </Section>
      )}

      {/* Strengths */}
      {strengths.length > 0 && (
        <Section title="Strengths">
          <BulletList items={strengths} />
        </Section>
      )}

      {/* Areas to improve */}
      {improvementAreas.length > 0 && (
        <Section title="Areas to develop">
          <BulletList items={improvementAreas} />
        </Section>
      )}

      {/* Suggested next steps */}
      {suggestedNextSteps.length > 0 && (
        <Section title="Suggested next steps">
          <BulletList items={suggestedNextSteps} />
        </Section>
      )}

      {/* Recommended learning areas */}
      {recommendedLearningAreas.length > 0 && (
        <Section title="Areas worth developing">
          <BulletList items={recommendedLearningAreas} />
        </Section>
      )}

      {/* Future fit note */}
      {report.future_fit_note && (
        <Section title="Looking ahead">
          <p className="text-sm leading-relaxed text-[var(--brand-gray-admin)]">
            {report.future_fit_note}
          </p>
        </Section>
      )}

      {/* Encouragement */}
      {report.encouragement && (
        <Section title="A final note">
          <p className="text-sm italic leading-relaxed text-[var(--brand-gray-admin)]">
            {report.encouragement}
          </p>
        </Section>
      )}
    </div>
  );
}
