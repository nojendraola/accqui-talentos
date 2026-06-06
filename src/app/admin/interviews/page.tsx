// Interviews — Server Component stub. Scheduling lands in the next phase.
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Interviews" };

export default function InterviewsPage() {
  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Interviews
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Scheduling, scorecards, and outcomes.
        </p>
      </header>

      <div className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-[var(--border)] bg-white px-6 py-20 text-center">
        <div
          aria-hidden
          className="mb-4 h-10 w-10 rounded-[var(--radius-md)] bg-[var(--brand-gold)]/15 ring-1 ring-inset ring-[var(--brand-gold)]/30"
        />
        <p className="text-sm font-medium text-[var(--brand-navy)]">
          Coming in the next phase
        </p>
        <p className="mt-1 max-w-sm text-sm text-[var(--brand-gray-admin)]">
          Booked interviews, scorecards, and outcomes will live here.
        </p>
      </div>
    </div>
  );
}
