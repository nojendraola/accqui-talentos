// Presentational status pill. No client interactivity — safe to render in
// Server Components (dashboard, list, profile).
import { STATUS_BADGE, STATUS_LABELS, type ApplicationStatus } from "@/lib/admin/status";

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  const style = STATUS_BADGE[status];
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset"
      style={{
        backgroundColor: style.bg,
        color: style.fg,
        // ring colour via boxShadow-like ring token isn't themable inline, so
        // set the ring colour through the CSS custom property Tailwind reads.
        "--tw-ring-color": style.ring,
      } as React.CSSProperties}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
