// Candidate-facing feedback page. Signed-in applicants see their sent
// interview feedback reports. Signed-out visitors are directed to sign in.
//
// Server Component. Identity is provider-neutral and every repository read is
// authorized by the exact verified UID. Email is display data only.
//
// SECURITY: Only columns on the candidate-safe allowlist are selected.
//           The repository requires an exact actor UID; Cloud SQL also forces
//           RLS. Internal fields (ai_summary,
//           feedback_summary, safety_*, scorecards, interviewer_notes,
//           risk_flags, approved_by, etc.) are never fetched.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { accountPortalReadRepository } from "@/lib/portal";
import { buildMetadata } from "@/lib/seo";
import {
  FeedbackView,
} from "@/components/portal/FeedbackView";
import { PortalTopBar } from "@/components/portal/PortalTopBar";

export const metadata: Metadata = buildMetadata({
  title: "Your interview feedback",
  description:
    "Read the personalised feedback from your Accqui interview: what went well, where to grow, and what comes next.",
  path: "/portal/feedback",
});

// Force dynamic: provider-neutral identity reads a request cookie and must
// never be statically cached.
export const dynamic = "force-dynamic";

// ── page ─────────────────────────────────────────────────────────────────────

export default async function FeedbackPage() {
  const current = await currentBrowserIdentity();

  // ── Signed out ────────────────────────────────────────────────────────────
  // Phase 1 audit fix: was an inline signed-out card with a CTA pointing to
  // /portal (2-hop bounce through the redirect). Now redirects server-side
  // straight to sign-in with ?next= preserved.
  if (!current.ok) {
    redirect("/auth/signin?next=/portal/feedback");
  }
  const { account, reports } = await accountPortalReadRepository().getFeedback({
    userId: current.identity.userId,
  });
  const role = account?.role ?? null;

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-portal">
        <div className="play-portal__container">

          {/* Phase 2 audit fix: shared PortalTopBar gives every portal
              sub-page a sign-out button + clickable brand link. */}
          <PortalTopBar
            contextLabel="Your interview feedback"
            showBackToPortal
            userRole={role}
          />

          {/* ── Hero ─────────────────────────────────────────────────────── */}
          <div className="play-portal__hero">
            <div className="play-portal__greeting">
              Signed in as {account?.email ?? "your account"}
            </div>
            <h1 className="play-portal__h1">
              Your interview feedback.
            </h1>
          </div>

          {/* ── Reports list or empty state ────────────────────────────────
              v3: shared .play-portal__empty-title + the portal chip eyebrow
              replace the inline-styled one-offs (.play-portal__empty already
              centres, so no inline textAlign needed). */}
          {reports.length === 0 ? (
            <div className="play-portal__empty">
              <p className="play-eyebrow">
                Nothing here yet
              </p>
              <h2 className="play-portal__empty-title">
                No interview feedback has been shared yet.
              </h2>
              <p className="play-portal__status-body">
                When we&apos;ve had your interview and prepared your feedback,
                it&apos;ll appear here. We take care to get it right, so it
                won&apos;t be long.
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "clamp(24px, 4vw, 40px)" }}>
              {reports.map((report) => (
                <FeedbackView key={report.id} report={report} />
              ))}
            </div>
          )}

          {/* ── Footer ───────────────────────────────────────────────────── */}
          <div className="play-portal__foot">
            <span>
              Questions about your feedback?{" "}
              <a href="mailto:hello@accqui.com" className="play-portal__link">
                Write to us
              </a>
              .
            </span>
          </div>

        </div>
      </main>
    </div>
  );
}
