"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight, Building2, CalendarDays, ChevronRight, FileCheck2, Gift, LayoutDashboard, LogOut, Mail, Menu, ReceiptText, Search, Settings2, ShieldCheck, Users, X, type LucideIcon } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { REWARDS_WORKSPACE_NAV, rewardsWorkspaceNavigation, workspaceDestination } from "@/lib/rewards/admin-workspace-nav";

// Exact route keys make a new destination a compile-time mapping requirement,
// rather than silently shifting icons or rendering an undefined component.
const icons: Record<(typeof REWARDS_WORKSPACE_NAV)[number]["href"], LucideIcon> = {
  "/admin/rewards": LayoutDashboard,
  "/admin/rewards/partners": Building2,
  "/admin/rewards/offers": Gift,
  "/admin/rewards/rent": FileCheck2,
  "/admin/rewards/evidence-holds": ShieldCheck,
  "/admin/rewards/ledger": ReceiptText,
  "/admin/rewards/redemptions": Gift,
  "/admin/rewards/club": Users,
  "/admin/rewards/loyalty": Gift,
  "/admin/rewards/rent-challenges": FileCheck2,
  "/admin/rewards/privacy-cases": ShieldCheck,
  "/admin/rewards/campaigns": Mail,
  "/admin/rewards/referral-rules": Users,
  "/admin/rewards/members": Users,
  "/admin/rewards/events": CalendarDays,
  "/admin/rewards/messages": Mail,
  "/admin/rewards/audit": ShieldCheck,
  "/admin/rewards/economics": Settings2,
};

export function RewardsAdminShell({ children, displayName, operationsEnabled, designPreview, merchantLoyalty = false }: {
  children: React.ReactNode; displayName: string; operationsEnabled: boolean; designPreview: boolean; merchantLoyalty?: boolean;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const searchOpenerRef = useRef<HTMLElement | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const [mobile, setMobile] = useState(false);
  const navigation = rewardsWorkspaceNavigation(merchantLoyalty);
  const active = workspaceDestination(pathname, navigation);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    const opener = searchOpenerRef.current;
    const target = opener?.isConnected && !opener.closest('[inert]') ? opener : searchButtonRef.current;
    target?.focus();
    if (document.activeElement !== target) searchButtonRef.current?.focus();
    searchOpenerRef.current = null;
  }, []);
  const openSearch = useCallback(() => {
    searchOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearchOpen(true);
  }, []);
  const closeMenu = () => { setMenuOpen(false); menuRef.current?.focus(); };

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (searchOpen) closeSearch(); else openSearch();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [searchOpen, closeSearch, openSearch]);

  useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setMobile(media.matches);
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (menuOpen && mobile) sidebarRef.current?.querySelector<HTMLAnchorElement>("a")?.focus();
  }, [menuOpen, mobile]);

  const go = () => { setMenuOpen(false); setSearchOpen(false); setSearch(""); };
  const results = navigation.filter((item) => item.label.toLowerCase().includes(search.toLowerCase()));

  return <div className="rw-shell" data-brand="rewards-workspace">
    <a className="rw-skip" href="#main-content">Skip to workspace</a>
    {menuOpen && <button className="rw-menu-backdrop" aria-label="Close navigation" onClick={closeMenu} />}
    <aside ref={sidebarRef} inert={mobile && !menuOpen} className={`rw-sidebar ${menuOpen ? "is-open" : ""}`} id="rewards-workspace-navigation" onKeyDown={(event) => {
      if (event.key === "Escape") closeMenu();
      if (mobile && menuOpen && event.key === "Tab") {
        const elements = [...event.currentTarget.querySelectorAll<HTMLElement>('button, a')];
        if (event.shiftKey && document.activeElement === elements[0]) { event.preventDefault(); elements.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === elements.at(-1)) { event.preventDefault(); elements[0]?.focus(); }
      }
    }}>
      <Link href="/admin/rewards" className="rw-brand" aria-label="Accqui daily workspace" onClick={go}>
        <Logo variant="wordmark" tone="paper" size="md" asLink={false} />
        <span>REWARDS · SUPER ADMIN</span>
      </Link>
      <button className="rw-menu-close" onClick={closeMenu} aria-label="Close navigation"><X size={20} /></button>
      <nav aria-label="Rewards administration">
        {(["workspace", "operations"] as const).map((group) => <div className="rw-nav-group" key={group}>
          <p>{group === "workspace" ? "Your workspace" : "Operations"}</p>
          {navigation.map((item) => {
            if (item.group !== group) return null;
            const Icon = icons[item.href];
            const selected = active?.href === item.href;
            return <Link key={item.href} href={item.href} onClick={go} aria-current={selected ? "page" : undefined} className={selected ? "is-active" : ""}><Icon size={18} aria-hidden /><span>{item.label}</span>{selected && <ChevronRight size={14} aria-hidden />}</Link>;
          })}
        </div>)}
      </nav>
      <div className="rw-sidebar-footer">
        <Link href="/rent-rewards" onClick={go}>View public website <ArrowUpRight size={15} aria-hidden /></Link>
        <div className="rw-account"><span className="rw-avatar" aria-hidden>{displayName.charAt(0).toUpperCase()}</span><div><strong>{displayName}</strong><small>Super Admin</small></div></div>
        <form action="/auth/signout" method="post"><button type="submit"><LogOut size={16} aria-hidden /> Sign out</button></form>
      </div>
    </aside>
    <div className="rw-main">
      <header className="rw-topbar">
        <button ref={menuRef} type="button" className="rw-mobile-toggle" aria-expanded={menuOpen} aria-controls="rewards-workspace-navigation" onClick={() => setMenuOpen((value) => !value)} aria-label="Open workspace navigation"><Menu size={22} /></button>
        <div className="rw-breadcrumb"><span>Accqui</span><ChevronRight size={14} aria-hidden /><strong>{active?.label ?? "Workspace"}</strong></div>
        <button ref={searchButtonRef} className="rw-search-trigger" type="button" aria-label="Jump to a tool" onClick={openSearch}><Search size={16} aria-hidden /><span>Jump to a tool</span><kbd>⌘ K</kbd></button>
        <span className={`rw-environment ${designPreview || !operationsEnabled ? "is-preview" : ""}`}><i />{designPreview ? "Design preview" : operationsEnabled ? "Connected workspace" : "Controls off"}</span>
      </header>
      <main className="rw-content" id="main-content" tabIndex={-1}>{children}</main>
      <footer className="rw-footer"><span>Accqui Rent Rewards</span><span>Server-authorised · Auditable · GCP</span></footer>
    </div>
    {searchOpen && <div className="rw-search-backdrop" onClick={closeSearch}>
      <section className="rw-command" role="dialog" aria-modal="true" aria-labelledby="rw-search-title" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
        if (event.key === "Escape") closeSearch();
        if (event.key === "Tab") {
          const elements = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, a')];
          if (event.shiftKey && document.activeElement === elements[0]) { event.preventDefault(); elements.at(-1)?.focus(); }
          else if (!event.shiftKey && document.activeElement === elements.at(-1)) { event.preventDefault(); elements[0]?.focus(); }
        }
      }}>
        <div className="rw-command-search"><Search size={20} aria-hidden /><label className="sr-only" id="rw-search-title" htmlFor="rw-tool-search">Find a workspace tool</label><input id="rw-tool-search" ref={searchRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Where do you want to go?" /><button onClick={closeSearch} aria-label="Close tool search"><X size={18} /></button></div>
        <div className="rw-command-results">{results.length ? results.map((item) => <Link href={item.href} key={item.href} onClick={go}><span>{item.label}</span><ChevronRight size={16} aria-hidden /></Link>) : <p>No matching tools. Try “offers” or “members”.</p>}</div>
        <small>Search workspace destinations. Member data is never sent to search.</small>
      </section>
    </div>}
  </div>;
}
