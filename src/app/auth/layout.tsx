import type { Metadata } from "next";

// Blanket noindex for the whole /auth/* tree (sign in, sign up, forgot, reset,
// callback). These are private, single-purpose surfaces: they must never appear
// in search results, and a self-referential canonical on each page would
// otherwise invite indexing. A layout-level robots directive is inherited by
// every page below unless a page overrides it — mirroring admin/layout.tsx.
//
// robots.txt Disallow is defence-in-depth only: a disallowed URL can't be
// crawled to SEE a noindex, so this meta tag is the authoritative control.
//
// Pure pass-through: it adds no chrome and changes no rendering.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
