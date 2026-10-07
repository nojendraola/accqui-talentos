// Account settings — the user's profile + password page.
//
// Mounted at /portal/settings. Requires sign-in. Shows:
//   - Email (read-only)
//   - Role badge (read-only)
//   - Display name (editable via form)
//   - Change password form
//
// Both forms call server actions defined in src/app/auth/actions.ts.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { accountPortalReadRepository } from "@/lib/portal";
import { PortalTopBar } from "@/components/portal/PortalTopBar";
import { AccountSettingsForm } from "@/components/portal/AccountSettingsForm";
import { buildMetadata } from "@/lib/seo";
import { portalLegacyWritesAvailable } from "../write-capability";

export const metadata: Metadata = buildMetadata({
  title: "Account settings",
  description: "Update your display name and password.",
  path: "/portal/settings",
});

export default async function AccountSettingsPage() {
  const current = await currentBrowserIdentity();
  if (!current.ok) {
    redirect("/auth/signin?next=/portal/settings");
  }

  const profile = await accountPortalReadRepository().getOwnProfile({
    userId: current.identity.userId,
  });
  const role = profile?.role ?? null;
  const email = profile?.email ?? "";
  const fullName = profile?.fullName ?? "";

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">
        Skip to content
      </a>
      <main id="main" className="play-portal">
        {/* Container stays at the shared portal width so the brand and the
            right-side buttons don't jump horizontally on navigation; only
            the content column below is narrowed. */}
        <div className="play-portal__container">
          <PortalTopBar
            contextLabel="Account"
            showBackToPortal
            userRole={role}
            showAccountSettings={false}
          />

          <div style={{ maxWidth: 720 }}>
            <div className="play-portal__hero" style={{ paddingBottom: 12 }}>
              <div className="play-portal__greeting">Account settings</div>
              <h1 className="play-portal__h1">Your account.</h1>
            </div>

            {/* Read-only info card */}
            <div
              className="play-card"
              style={{ padding: 24, marginBottom: 24 }}
            >
              <h2 className="play-eyebrow">Account info</h2>
              <dl
                style={{
                  display: "grid",
                  gridTemplateColumns: "auto 1fr",
                  gap: "12px 20px",
                  marginTop: 16,
                  marginBottom: 0,
                  fontSize: 15,
                }}
              >
                <dt style={{ color: "var(--muted)", fontWeight: 600 }}>Email</dt>
                <dd style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                  {email}
                </dd>
                <dt style={{ color: "var(--muted)", fontWeight: 600 }}>Role</dt>
                <dd style={{ margin: 0 }}>
                  {role === "super_admin"
                    ? "Super admin"
                    : role === "admin"
                      ? "Admin"
                      : "Applicant"}
                </dd>
              </dl>
              <p
                style={{
                  fontSize: 13,
                  color: "var(--muted)",
                  marginTop: 16,
                  marginBottom: 0,
                }}
              >
                Need to change your email? Write to{" "}
                <a href="mailto:hello@accqui.com" className="play-portal__link">
                  hello@accqui.com
                </a>{" "}
                and we&apos;ll sort it.
              </p>
            </div>

            {/* Editable name + password */}
            {portalLegacyWritesAvailable(current.identity) ? <AccountSettingsForm initialName={fullName} /> : (
              <div className="play-card" role="status" style={{ padding: 24, marginBottom: 24 }}>
                <p>Display name: {fullName || "Not set"}</p>
                <p>Name and password changes are unavailable for this account connection. Contact <a href="mailto:hello@accqui.com">hello@accqui.com</a> for help.</p>
              </div>
            )}

            {/* Useful links — GDPR data + sign-out hint */}
            <div className="play-portal__foot">
              <Link href="/portal/data" className="play-portal__link">
                Your data rights →
              </Link>
              <span>
                Sign out from the top bar. Your session ends instantly and
                you&apos;ll need to sign back in.
              </span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
