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
import { supabaseServer } from "@/lib/supabase/server";
import { PortalTopBar } from "@/components/portal/PortalTopBar";
import { AccountSettingsForm } from "@/components/portal/AccountSettingsForm";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Account settings",
  description: "Update your display name and password.",
  path: "/portal/settings",
});

export default async function AccountSettingsPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/auth/signin?next=/portal/settings");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name, email")
    .eq("id", user.id)
    .maybeSingle();
  const role =
    profile?.role === "admin" || profile?.role === "super_admin"
      ? (profile.role as "admin" | "super_admin")
      : null;
  const email = profile?.email ?? user.email ?? "";
  const fullName = profile?.full_name ?? "";

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">
        Skip to content
      </a>
      <main id="main" className="play-portal">
        <div
          className="play-portal__container"
          style={{ maxWidth: 720, margin: "0 auto" }}
        >
          <PortalTopBar
            contextLabel="Account"
            showBackToPortal
            userRole={role}
            showAccountSettings={false}
          />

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
              <dd style={{ margin: 0 }}>
                <code style={{ fontSize: 14 }}>{email}</code>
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
              <a
                href="mailto:hello@accqui.com"
                style={{
                  color: "var(--blue)",
                  textDecoration: "underline",
                  textUnderlineOffset: 3,
                }}
              >
                hello@accqui.com
              </a>{" "}
              and we&apos;ll sort it.
            </p>
          </div>

          {/* Editable name + password */}
          <AccountSettingsForm initialName={fullName} />

          {/* Useful links — GDPR data + sign-out hint */}
          <div
            className="play-portal__foot"
            style={{ marginTop: 32, paddingTop: 24 }}
          >
            <Link
              href="/portal/data"
              style={{
                color: "var(--blue)",
                textDecoration: "underline",
                textUnderlineOffset: "3px",
                fontWeight: 600,
              }}
            >
              Your data rights →
            </Link>
            <span>
              Sign out from the top bar — your session ends instantly and
              you&apos;ll need to sign back in.
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}
