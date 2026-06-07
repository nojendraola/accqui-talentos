// GDPR self-service page for signed-in applicants.
//
// Server Component (Next 15 default). Session is read via the cookie-backed
// supabaseServer client. We only look at the applicant's own rows — matched
// by user_id OR email to cover rows created before sign-in (same pattern as
// the main portal page). The DataRights client component handles the interactive
// export and deletion actions.

import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { DataRights } from "@/components/portal/DataRights";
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
  }).format(d);
}

export default async function DataRightsPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── Signed out ─────────────────────────────────────────────────────────────
  if (!user) {
    return (
      <div className="dsgn-play">
        <a href="#main" className="play-skip">Skip to content</a>
        <main id="main" className="play-portal">
          <div className="play-portal__container">

            <div className="play-portal__topbar">
              <span className="play-portal__brand">
                accqui<span className="play-portal__brand-dot">.</span>
                <span className="play-portal__brand-sub">Your data</span>
              </span>
            </div>

            <div className="play-portal__hero">
              <div className="play-portal__greeting">Data rights</div>
              <h1 className="play-portal__h1">
                Your data, your call.
              </h1>
            </div>

            <div className="play-card" style={{ maxWidth: 560 }}>
              <p style={{ fontSize: "17px", lineHeight: 1.6, color: "var(--muted)", marginBottom: "24px" }}>
                To manage your data — download it, request deletion, or correct
                something — you&apos;ll need to sign in first. We use this to make sure
                we&apos;re only showing you your own information.
              </p>
              <div className="play-portal__actions">
                <Link
                  href="/portal"
                  className="play-portal__btn play-portal__btn--primary"
                >
                  Sign in to your portal →
                </Link>
              </div>
              <p style={{ marginTop: "20px", fontSize: "14px", lineHeight: 1.55, color: "var(--muted)" }}>
                No account yet?{" "}
                <a
                  href="mailto:hello@accqui.com"
                  style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px", fontWeight: 600 }}
                >
                  Write to us
                </a>{" "}
                and we&apos;ll handle your request directly.
              </p>
            </div>

          </div>
        </main>
      </div>
    );
  }

  // ── Signed in: read applicant state ──────────────────────────────────────
  // Use admin client to read across both user_id and email without RLS
  // getting in the way (the user is already verified above via their session).
  const email = user.email ?? "";
  const admin = supabaseAdmin();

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

          {/* Top bar */}
          <div className="play-portal__topbar">
            <span className="play-portal__brand">
              accqui<span className="play-portal__brand-dot">.</span>
              <span className="play-portal__brand-sub">Your data</span>
            </span>
            <Link href="/portal" className="play-portal__btn">
              ← Back to portal
            </Link>
          </div>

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
            <div className="play-prose__eyebrow">Your rights</div>
            <div className="play-prose">
              <p>
                Under UK GDPR you have the right to know what data we hold, to download
                a copy, to have it corrected, and to have it deleted. We take these
                rights seriously — they are not a tick-box, they are yours.
              </p>
              <ul>
                <li>
                  <strong>Download</strong> — a complete JSON export of your application data, ready now.
                </li>
                <li>
                  <strong>Delete</strong> — request removal of all personal data; we act within 30 days.
                </li>
                <li>
                  <strong>Correct / withdraw consent</strong> — email us and we&apos;ll update it within 30 days.
                </li>
              </ul>
            </div>
          </div>

          {/* Deletion already requested — surface it clearly */}
          {deletionRequestedAt && (
            <div
              className="play-card"
              role="status"
              style={{
                marginBottom: "24px",
                borderColor: "var(--coral)",
                borderWidth: "1.5px",
                background: "rgba(255, 77, 109, 0.06)",
              }}
            >
              <strong>Deletion requested on {formatDate(deletionRequestedAt)}.</strong>{" "}
              We&apos;ll remove your data within 30 days of that date and send you a
              confirmation. If you have questions, write to{" "}
              <a
                href="mailto:hello@accqui.com"
                style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px" }}
              >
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
              <Link
                href="/privacy"
                style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px", fontWeight: 600 }}
              >
                full privacy notice
              </Link>
              , or write to us at{" "}
              <a
                href="mailto:hello@accqui.com"
                style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px", fontWeight: 600 }}
              >
                hello@accqui.com
              </a>
              . You can also complain to the{" "}
              <a
                href="https://ico.org.uk/"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px" }}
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
