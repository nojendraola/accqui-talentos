// Accessible route-level loading indicator, shared by segment loading.tsx
// files (admin, portal, community, book). Rendered by the App Router while a
// slow async Server Component streams in, so the user sees a branded spinner
// instead of a blank frame.
//
// Uses currentColor (via border-current) so it adapts to whichever token scope
// it renders under — the navy/gold admin shell or the .dsgn-play public scope —
// without knowing which. role="status" + sr-only text announce it to AT; the
// spinner itself is aria-hidden. Honours reduced-motion by falling back to a
// static ring (animate-spin is suppressed by the design system's global
// prefers-reduced-motion rule and by Tailwind's motion-safe defaults).

export function RouteLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[60svh] w-full items-center justify-center"
    >
      <span className="sr-only">{label}</span>
      <span
        aria-hidden="true"
        className="h-8 w-8 animate-spin rounded-full border-2 border-current border-t-transparent opacity-40"
      />
    </div>
  );
}
