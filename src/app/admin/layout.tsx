// Provider-isolated server shell. Rewards requires verified Identity Platform
// identity and its exact active Cloud SQL super-admin grant. Careers retains
// its existing profile authority and visual shell.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { messagingRepository } from "@/lib/messaging";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminNav } from "@/components/admin/AdminNav";
import { AdminMobileNav } from "@/components/admin/AdminMobileNav";
import { NotificationBell } from "@/components/NotificationBell";
import { Logo } from "@/components/ui/Logo";
import { productHome, productLabel, productSurface } from "@/lib/product-surface";
import { getAdminPartnerAccessSummary } from "@/lib/rewards/partner-access";
import { RewardsAdminShell } from "@/components/rewards/admin/RewardsAdminShell";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { layoutSignInHref } from "@/lib/auth/layout-navigation";
import "./rewards/workspace.css";

// Privileged pages must be rendered for the current request, never baked into
// static HTML. Rewards takes its GCP branch before any Careers repository read.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Accqui Intelligence" },
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const surface = productSurface();
  const designPreview =
    process.env.NODE_ENV !== "production" &&
    process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true";

  let profile: {
    role: "admin" | "super_admin";
    full_name: string | null;
    email: string;
  } | null = designPreview
    ? {
        role: "super_admin",
        full_name: "Ola",
        email: "design-preview@accqui.local",
      }
    : null;

  // Paused-template banner — a paused email template skips every send
  // silently, so the fact must be visible on every admin page, not only on
  // /admin/emails. The service-role read happens only after the provider-neutral
  // identity has resolved and that exact id has an admin profile. Resilient by
  // design: a failed read renders no banner rather than crashing the whole admin
  // shell — the Email health page still surfaces the resulting skipped sends.
  let pausedTemplateKeys: string[] = [];
  if (!designPreview) {
    const current = await currentBrowserIdentity();
    if (!current.ok) redirect(await layoutSignInHref("/admin", { fallback: surface === "rewards" ? "/admin/rewards" : "/admin" }));
    if (surface === "rewards") {
      const authority = await getAdminPartnerAccessSummary();
      if (authority.state === "unauthenticated") redirect(await layoutSignInHref("/admin", { reauth: true, fallback: "/admin/rewards" }));
      if (authority.state === "unavailable") return <AdminAccessUnavailable />;
      if (authority.state !== "ready") redirect("/");
      profile = {
        role: "super_admin",
        full_name: null,
        email: current.identity.verifiedEmail ?? "Accqui Super Admin",
      };
    } else {
      const supabase = supabaseAdmin();
      const { data: accountProfile, error } = await supabase
        .from("profiles")
        .select("role, full_name, email")
        .eq("id", current.identity.userId)
        .maybeSingle();

      if (error) return <AdminAccessUnavailable />;

      if (!accountProfile ||
          (accountProfile.role !== "admin" && accountProfile.role !== "super_admin")) {
        redirect("/");
      }
      profile = {
        role: accountProfile.role,
        full_name: accountProfile.full_name,
        email: accountProfile.email,
      };

      try {
        pausedTemplateKeys = [...await messagingRepository().listPausedTemplateKeys()];
      } catch (err) {
        console.error("admin/layout paused-templates read threw:", err);
      }
    }
  }

  if (!profile) redirect("/");

  const displayName = profile.full_name?.trim() || profile.email;

  if (surface === "rewards") {
    return <RewardsAdminShell displayName={displayName} operationsEnabled={isSuperAdminOperationsEnabled()} designPreview={designPreview} merchantLoyalty={process.env.REWARDS_MERCHANT_LOYALTY_ENABLED === "true"}>{children}</RewardsAdminShell>;
  }

  return (
    <div
      data-brand="admin"
      className="min-h-screen flex bg-[var(--brand-cream-admin)] text-[var(--brand-ink-admin)] relative"
    >
      {/* Group 8 fix (audit A8): skip-nav for keyboard users — bypasses
          the sidebar nav (or the mobile hamburger sheet) and lands at the
          main content. .admin-skip styles live in globals.css under
          [data-brand="admin"]. */}
      <a href="#main-content" className="admin-skip">
        Skip to main content
      </a>
      {/* Fixed sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col p-4 md:flex">
        <div className="flex h-full flex-col rounded-[var(--radius-card)] bg-[var(--brand-navy)] text-[var(--brand-cream-admin)] shadow-sm">
          {/* Brand — clickable home-link escape back to the public site. */}
          <div className="px-6 pt-6 pb-5">
            <Link
              href={productHome(surface)}
              aria-label={`${productLabel(surface)} home`}
              className="flex items-center gap-2.5 rounded-md transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-[var(--brand-gold)] focus-visible:outline-offset-2"
            >
              <Logo variant="wordmark" tone="paper" size="sm" asLink={false} />
              <span className="text-sm font-semibold tracking-tight">
                Careers
              </span>
            </Link>
            <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-[var(--brand-gold)]/80">
              Admin
            </p>
          </div>

          <AdminNav surface={surface} />

          {/* Account + sign out */}
          <div className="mt-auto border-t border-white/10 px-4 pb-5 pt-4">
            <div className="px-2 pb-3">
              <p className="truncate text-sm font-medium">{displayName}</p>
              <p className="truncate text-xs text-white/55">{profile.email}</p>
            </div>
            {/* Sign-out posts to /auth/signout (built by the portal agent). */}
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="w-full cursor-pointer rounded-[var(--radius-md)] border border-white/15 px-3 py-2 text-left text-sm text-white/80 transition-colors hover:border-[var(--brand-gold)]/50 hover:bg-white/5 hover:text-white"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Mobile top bar — visible only below md breakpoint.
          Brand on the left links back to admin home; hamburger on the right
          opens a sheet exposing every admin destination (the shared list in
          src/lib/admin/nav.ts). h-14 here pairs with the content area's
          pt-14 below — change one, change both. */}
      <div className="fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[var(--brand-navy)]/10 bg-[var(--brand-navy)] px-4 md:hidden">
        <Link
          href="/admin"
          aria-label="Admin dashboard"
          className="flex items-center gap-2 rounded-md transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-[var(--brand-gold)] focus-visible:outline-offset-2"
        >
          <Logo variant="wordmark" tone="paper" size="xs" asLink={false} />
          <span className="text-sm font-semibold text-white">
            Careers Admin
          </span>
        </Link>
        <AdminMobileNav surface={surface} />
      </div>

      {/* Content area — pt-14 clears the fixed h-14 mobile topbar above. */}
      <div className="flex-1 pt-14 md:pl-64 md:pt-0">
        <header className="flex items-center justify-end gap-3 px-5 pt-6 md:px-10">
          {!designPreview && <NotificationBell tone="admin" />}
        </header>
        <main id="main-content" className="mx-auto max-w-6xl px-5 py-8 md:px-10 md:pb-12 md:pt-6">
          {/* Slim amber strip: paused templates skip sends silently, so the
              state is announced on every admin page until it is resolved. */}
          {pausedTemplateKeys.length > 0 && (
            <div
              role="status"
              className="mb-6 rounded-[var(--radius-md)] border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <strong>
                {pausedTemplateKeys.length === 1
                  ? "1 email template paused"
                  : `${pausedTemplateKeys.length} email templates paused`}
              </strong>
              :{" "}
              <span className="font-mono text-xs">
                {pausedTemplateKeys.join(", ")}
              </span>
              . Paused templates skip sends silently. Re-enable in{" "}
              <Link
                href="/admin/email-templates"
                className="font-medium underline underline-offset-2 hover:text-amber-700"
              >
                Email templates
              </Link>
              .
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}

function AdminAccessUnavailable() {
  return <main className="mx-auto max-w-xl px-6 py-16"><h1>Admin access could not be checked</h1><p role="status">The access service is unavailable. Refresh this page to retry.</p></main>;
}
