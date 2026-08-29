import type { Metadata } from "next";

// Blanket noindex for the whole /portal/* tree (applicant workspace, data
// rights, feedback, settings). These are per-user, auth-gated surfaces: they
// must never be indexed, and each page's self-referential canonical would
// otherwise be a positive indexing signal. A layout-level robots directive is
// inherited by every page below — mirroring admin/layout.tsx.
//
// Pure pass-through: it adds no chrome and changes no rendering (the pages read
// their own session and gate access).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
