// Admin shell — Server Component.
// Gates the entire /admin tree: only signed-in users whose profiles.role is
// 'admin' or 'super_admin' may see anything here; everyone else is redirected
// to the public root. Wraps the tree in data-brand="admin" so the Navy/Gold
// tokens from globals.css apply.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { AdminNav } from "@/components/admin/AdminNav";
import { NotificationBell } from "@/components/NotificationBell";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Admin · Accqui TalentOS" },
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name, email")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/");
  }

  const displayName = profile.full_name?.trim() || profile.email;

  return (
    <div
      data-brand="admin"
      className="min-h-screen flex bg-[var(--brand-cream-admin)] text-[var(--brand-ink-admin)]"
    >
      {/* Fixed sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col p-4 md:flex">
        <div className="flex h-full flex-col rounded-[var(--radius-card)] bg-[var(--brand-navy)] text-[var(--brand-cream-admin)] shadow-sm">
          {/* Brand — real logo replacing the gold placeholder square. */}
          <div className="px-6 pt-6 pb-5">
            <div className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icon.svg"
                alt=""
                aria-hidden
                className="h-7 w-7 rounded-[8px] shadow-[0_2px_8px_rgba(0,0,0,0.25)]"
              />
              <span className="text-sm font-semibold tracking-tight">
                Accqui TalentOS
              </span>
            </div>
            <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-[var(--brand-gold)]/80">
              Admin
            </p>
          </div>

          <AdminNav />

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

      {/* Mobile top bar — visible only below md breakpoint */}
      <div className="fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-3 border-b border-[var(--brand-navy)]/10 bg-[var(--brand-navy)] px-4 py-3 md:hidden">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon.svg"
            alt=""
            aria-hidden
            className="h-6 w-6 rounded-[6px]"
          />
          <span className="text-sm font-semibold text-white">
            Accqui Admin
          </span>
        </div>
        <nav className="flex items-center gap-1" aria-label="Admin mobile">
          <Link
            href="/admin"
            className="rounded-[var(--radius-md)] px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/10 hover:text-white"
          >
            Home
          </Link>
          <Link
            href="/admin/applications"
            className="rounded-[var(--radius-md)] px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/10 hover:text-white"
          >
            Apps
          </Link>
          <Link
            href="/admin/interviews"
            className="rounded-[var(--radius-md)] px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/10 hover:text-white"
          >
            Interviews
          </Link>
        </nav>
      </div>

      {/* Content area */}
      <div className="flex-1 pt-[52px] md:pl-64 md:pt-0">
        <header className="flex items-center justify-end gap-3 px-5 pt-6 md:px-10">
          <NotificationBell tone="admin" />
        </header>
        <main className="mx-auto max-w-6xl px-5 py-8 md:px-10 md:pb-12 md:pt-6">
          {children}
        </main>
      </div>
    </div>
  );
}
