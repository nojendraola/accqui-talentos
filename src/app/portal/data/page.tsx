// GDPR self-service page for signed-in applicants.
//
// Server Component. Identity and reads are provider-neutral; every row is
// authorized by the exact verified UID. The interactive export and deletion
// actions remain Supabase-only writes during this migration stage.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { accountPortalReadRepository } from "@/lib/portal";
import { DataRights } from "@/components/portal/DataRights";
import { PortalTopBar } from "@/components/portal/PortalTopBar";
import { buildMetadata } from "@/lib/seo";
import { portalLegacyWritesAvailable } from "../write-capability";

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
  const current = await currentBrowserIdentity();

  // ── Signed out ─────────────────────────────────────────────────────────────
  // Phase 1 audit fix: previously this rendered an inline signed-out card
  // with a link to /portal (which redirects back to /auth/signin?next=/portal
  // — a 2-hop bounce that loses the original destination). Now we redirect
  // server-side straight to the sign-in page with ?next= preserved, mirroring
  // the pattern in /portal/page.tsx.
  if (!current.ok) {
    redirect("/auth/signin?next=/portal/data");
  }

  const {
    account,
    applicantName,
    deletionRequestedAt,
    exportRequestedAt,
  } = await accountPortalReadRepository().getDataRights({
    userId: current.identity.userId,
  });
  const role = account?.role ?? null;

  const firstName = applicantName ? applicantName.split(" ")[0] : null;
  const legacyWritesAvailable = portalLegacyWritesAvailable(current.identity);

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
              Signed in as {account?.email ?? "your account"}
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
                  <strong>Download</strong>: {legacyWritesAvailable ? "a JSON export of your application data." : "contact us for a copy of your application data."}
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
          {legacyWritesAvailable ? <DataRights
            deletionRequestedAt={deletionRequestedAt}
            exportRequestedAt={exportRequestedAt}
          /> : <div className="play-card" role="status">
            Online export and deletion requests are unavailable for this account connection. Email <a href="mailto:hello@accqui.com" className="play-portal__link">hello@accqui.com</a> to exercise your data rights.
          </div>}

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
