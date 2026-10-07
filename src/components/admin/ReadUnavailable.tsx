export function ReadUnavailable({ subject }: { subject: string }) {
  return (
    <p role="alert" className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-5 text-sm text-red-800">
      Couldn&apos;t load {subject}. This data is unavailable. Reload to retry.
    </p>
  );
}
