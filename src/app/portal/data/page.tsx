// GDPR self-service page for signed-in applicants.
//
// Server Component (Next 15 default). Session is read via the cookie-backed
// supabaseServer client. We only look at the applicant's own rows — matched
// by user_id OR email to cover rows created before sign-in (same pattern as
// the main portal page). The DataRights client component handles the interactive
// export and deletion actions.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { DataRights } from "@/components/portal/DataRights";
import { PortalTopBar } from "@/components/portal/PortalTopBar";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Your data rights",
  description:
    "Download all the data Accqui holds about you, request deletion, or get in touch about corrections.",
  path: "/portal/data",
});

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(d);
}

export default async function DataRightsPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── Signed out ─────────────────────────────────────────────────────────────
  // Phase 1 audit fix: previously this rendered an inline signed-out card
  // with a link to /portal (which redirects back to /auth/signin?next=/portal
  // — a 2-hop bounce that loses the original destination). Now we redirect
  // server-side straight to the sign-in page with ?next= preserved, mirroring
  // the pattern in /portal/page.tsx.
  if (!user) {
    redirect("/auth/signin?next=/portal/data");
  }

  // ── Signed in: read applicant state ──────────────────────────────────────
  // Use admin client to read across both user_id and email without RLS
  // getting in the way (the user is already verified above via their session).
  const email = user.email ?? "";
  const admin = supabaseAdmin();

  // Role for the topbar's "Admin →" link — without this, an admin's link
  // silently vanished on sub-pages and reappeared back on /portal.
  const { data: profileRow } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role =
    profileRow?.role === "admin" || profileRow?.role === "super_admin"
      ? (profileRow.role as "admin" | "super_admin")
      : null;

  const { data: applicants } = await admin
    .from("applicants")
    .select("id, full_name, data_deletion_requested_at, data_export_requested_at")
    .or(email ? `user_id.eq.${user.id},email.eq.${email}` : `user_id.eq.${user.id}`)
    .order("created_at", { ascending: false });

  // We surface the most recently set dates across all matched rows.
  let deletionRequestedAt: string | null = null;
  let exportRequestedAt: string | null = null;
  let applicantName: string | null = null;

  for (const row of applicants ?? []) {
    if (!applicantName && row.full_name) applicantName = row.full_name;
    if (row.data_deletion_requested_at) {
      if (
        !deletionRequestedAt ||
        row.data_deletion_requested_at > deletionRequestedAt
      ) {
        deletionRequestedAt = row.data_deletion_requested_at;
      }
    }
    if (row.data_export_requested_at) {
      if (
        !exportRequestedAt ||
        row.data_export_requested_at > exportRequestedAt
      ) {
        exportRequestedAt = row.data_export_requested_at;
      }
    }
  }

  const firstName = applicantName ? applicantName.split(" ")[0] : null;

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-portal">
        <div className="play-portal__container">

          {/* Phase 2 audit fix: shared PortalTopBar replaces the inline
              topbar so every portal sub-page has a clickable brand link AND
              a sign-out button (previously only /portal had sign-out). */}
          <PortalTopBar contextLabel="Your data" showBackToPortal userRole={role} />


          {/* Hero */}
          <div className="play-portal__hero">
            <div className="play-portal__greeting">
              Signed in as {user.email}
            </div>
            <h1 className="play-portal__h1">
              {firstName ? `${firstName}'s data.` : "Your data."}
            </h1>
          </div>

          {/* Rights summary — mirrors /privacy "Your rights" section */}
          <div className="play-card" style={{ marginBottom: "24px" }}>
            <div className="play-eyebrow">Your rights</div>
            {/* Phase 3 audit fix: .play-prose is a full-width article wrapper
                (720px max-width, generous padding). Applied inside a card here
                it forces the wrong typographic scale + padding. Replaced with
                a bare <div> using the standard portal prose pattern (17px,
                line-height 1.6). */}
            <div
              style={{
                fontSize: "16px",
                lineHeight: 1.65,
                color: "var(--ink)",
              }}
            >
              <p>
                Under UK GDPR you have the right to know what data we hold, to download
                a copy, to have it corrected, and to have it deleted. We take these
                rights seriously. They are not a tick-box, they are yours.
              </p>
              <ul>
                <li>
                  <strong>Download</strong>: a complete JSON export of your application data, ready now.
                </li>
                <li>
                  <strong>Delete</strong>: request removal of all personal data; we act within 30 days.
                </li>
                <li>
                  <strong>Correct / withdraw consent</strong>: email us and we&apos;ll update it within 30 days.
                </li>
              </ul>
            </div>
          </div>

          {/* Deletion already requested — surface it clearly.
              Semantic --error tokens, not --coral (decorative-only). */}
          {deletionRequestedAt && (
            <div
              className="play-card"
              role="status"
              style={{
                marginBottom: "24px",
                borderColor: "var(--error)",
                borderWidth: "1.5px",
                background: "rgba(196, 21, 62, 0.05)",
              }}
            >
              <strong>Deletion requested on {formatDate(deletionRequestedAt)}.</strong>{" "}
              We&apos;ll remove your data within 30 days of that date and send you a
              confirmation. If you have questions, write to{" "}
              <a href="mailto:hello@accqui.com" className="play-portal__link">
                hello@accqui.com
              </a>
              .
            </div>
          )}

          {/* Interactive actions panel */}
          <DataRights
            deletionRequestedAt={deletionRequestedAt}
            exportRequestedAt={exportRequestedAt}
          />

          {/* Footer note */}
          <div className="play-portal__foot">
            <span>
              Questions about how we handle data? Read our{" "}
              <Link href="/privacy" className="play-portal__link">
                full privacy notice
              </Link>
              , or write to us at{" "}
              <a href="mailto:hello@accqui.com" className="play-portal__link">
                hello@accqui.com
              </a>
              . You can also complain to the{" "}
              <a
                href="https://ico.org.uk/"
                target="_blank"
                rel="noopener noreferrer"
                className="play-portal__link"
              >
                ICO
              </a>{" "}
              if you&apos;re unhappy with how we&apos;ve handled your data.
            </span>
          </div>

        </div>
      </main>
    </div>
  );
}
