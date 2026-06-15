// /join/apply/resume?token=… — the one-click resume link from the follow-up
// email. The token is validated SERVER-SIDE (redeemResumeToken); only on success
// do we hand the applicant id to the client redirect. An expired / invalid /
// already-submitted link falls back to a calm sign-in prompt — never an error
// page, and never any exposure of draft data.

import Link from "next/link";
import type { Metadata } from "next";
import { redeemResumeToken } from "@/lib/auth/resumeToken";
import { ResumeRedirect } from "./ResumeRedirect";

export const dynamic = "force-dynamic"; // token state is per-request
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function ResumePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const applicantId = token ? await redeemResumeToken(token) : null;

  if (applicantId) {
    return <ResumeRedirect applicantId={applicantId} />;
  }

  // Invalid / expired / already-submitted — reassure and route to /portal,
  // where they can sign in and continue (or see their submitted status).
  return (
    <div className="dsgn-play">
      <main
        id="main"
        style={{
          minHeight: "60vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "48px 24px",
        }}
      >
        <div style={{ maxWidth: 460, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 12, color: "var(--ink, #111)" }}>
            This link has expired
          </h1>
          <p style={{ color: "var(--muted, #667)", lineHeight: 1.6, marginBottom: 24 }}>
            No problem — your application is still saved. Sign in to your portal
            and you can pick up right where you left off.
          </p>
          <Link
            href="/portal"
            className="play-btn play-btn-primary"
            style={{ display: "inline-flex" }}
          >
            Go to your portal
          </Link>
        </div>
      </main>
    </div>
  );
}
