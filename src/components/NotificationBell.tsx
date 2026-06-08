"use client";

/**
 * NotificationBell — in-app notification indicator and dropdown panel.
 *
 * Reads directly from the `notifications` table via the authenticated browser
 * client (RLS ensures each user sees only their own rows). No server action is
 * needed for read or mark-read operations.
 *
 * Props:
 *   tone — "mission" (portal, public) or "admin" (admin shell). Controls the
 *           colour palette and border-radius. Defaults to "mission".
 *
 * Mounting:
 *   - Admin header:  <NotificationBell tone="admin" />
 *   - Portal header: <NotificationBell />  (tone defaults to "mission")
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/types";

// ── Types ────────────────────────────────────────────────────────────────────

type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

type Tone = "mission" | "admin";

interface Props {
  tone?: Tone;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(
    new Date(iso),
  );
}

// ── Component ────────────────────────────────────────────────────────────────

export function NotificationBell({ tone = "mission" }: Props) {
  const router = useRouter();
  const isAdmin = tone === "admin";

  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  // null = not yet checked, false = definitely no user
  const [hasUser, setHasUser] = useState<boolean | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // ── Auth check (once on mount) ───────────────────────────────────────────
  useEffect(() => {
    const supabase = supabaseBrowser();
    supabase.auth.getUser().then(({ data: { user } }) => {
      setHasUser(!!user);
    });
  }, []);

  // ── Initial load + 60-second poll for unread count ──────────────────────
  // setState lives inside the async callback (not the synchronous effect
  // body), so we only update state in response to the fetch resolving.
  useEffect(() => {
    if (!hasUser) return;
    let cancelled = false;
    const loadUnread = async () => {
      const supabase = supabaseBrowser();
      const { count } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .is("read_at", null);
      if (!cancelled) setUnreadCount(count ?? 0);
    };
    loadUnread();
    const intervalId = setInterval(loadUnread, 60_000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [hasUser]);

  // ── Fetch full list when the panel opens ─────────────────────────────────
  useEffect(() => {
    if (!open || !hasUser) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const supabase = supabaseBrowser();
      const { data } = await supabase
        .from("notifications")
        .select("id, user_id, kind, title, body, url, read_at, created_at")
        .order("created_at", { ascending: false })
        .limit(15);
      if (cancelled) return;
      setNotifications(data ?? []);
      setUnreadCount((data ?? []).filter((n) => !n.read_at).length);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, hasUser]);

  // ── Close panel on outside click or Escape ───────────────────────────────
  useEffect(() => {
    if (!open) return;

    function handleClick(e: MouseEvent) {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        buttonRef.current &&
        !buttonRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  // ── Focus management for the notification dialog (audit fix A3) ──────────
  // On open: move focus into the panel (first focusable element, or the panel
  //          itself as fallback) and set up a focus trap.
  // On close: restore focus to the bell button so keyboard users aren't lost.
  // Trap pattern matches ConsentModal — Tab cycles within the panel.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const focusables = panel.querySelectorAll<HTMLElement>(
      'a, button, [href], select, textarea, input, [tabindex]:not([tabindex="-1"])',
    );
    (focusables[0] ?? panel).focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      const items = Array.from(
        panel!.querySelectorAll<HTMLElement>(
          'a, button, [href], select, textarea, input, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute("disabled"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      // Restore focus to the trigger button on close.
      buttonRef.current?.focus();
    };
  }, [open]);

  // ── Mark one notification read ───────────────────────────────────────────
  async function markRead(id: string) {
    const supabase = supabaseBrowser();
    const now = new Date().toISOString();
    await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("id", id)
      .is("read_at", null); // idempotent: only update if currently unread
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read_at: now } : n)),
    );
    setUnreadCount((c) => Math.max(0, c - 1));
  }

  // ── Mark all unread notifications as read ───────────────────────────────
  async function markAllRead() {
    const unread = notifications.filter((n) => !n.read_at);
    if (unread.length === 0) return;
    const supabase = supabaseBrowser();
    const now = new Date().toISOString();
    await supabase
      .from("notifications")
      .update({ read_at: now })
      .is("read_at", null);
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? now })));
    setUnreadCount(0);
  }

  // ── Handle notification row click ────────────────────────────────────────
  async function handleNotificationClick(n: NotificationRow) {
    if (!n.read_at) await markRead(n.id);
    if (n.url) {
      setOpen(false);
      router.push(n.url);
    }
  }

  // Render nothing if we know there's no signed-in user
  if (hasUser === false) return null;

  // ── Style tokens ─────────────────────────────────────────────────────────

  // Audit fix A4: replaced focus-visible:outline-none + box-shadow ring with
  // a real outline that survives Windows High Contrast Mode. The box-shadow
  // ring is kept as a soft enhancement, but the outline is the source of truth.
  const buttonBase = isAdmin
    ? "relative flex items-center justify-center w-9 h-9 rounded-lg text-white/70 hover:bg-white/10 hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-gold)] focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)]"
    : "relative flex items-center justify-center w-9 h-9 border-2 text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-rust)] focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-[var(--brand-rust)]";

  const badgeBg = isAdmin ? "bg-[var(--brand-gold)]" : "bg-[var(--brand-rust)]";
  const badgeText = isAdmin ? "text-[var(--brand-navy)]" : "text-[var(--brand-cream)]";

  const panelBg = isAdmin ? "bg-[var(--brand-navy)]" : "bg-[var(--brand-cream)]";
  const panelBorder = isAdmin ? "border border-white/10" : "border-2 border-[var(--brand-ink)]";
  const panelRadius = isAdmin ? "rounded-xl" : ""; // mission = hard-edged

  const headerText = isAdmin ? "text-white/50" : "text-[var(--brand-gray)]";
  const headerBorder = isAdmin ? "border-b border-white/10" : "border-b-2 border-[var(--brand-ink)]";

  const markAllBtn = isAdmin
    ? "text-[var(--brand-gold)] text-xs hover:underline"
    : "text-[var(--brand-rust)] text-xs font-bold uppercase tracking-[0.12em] hover:underline";

  const unreadItemBg = isAdmin ? "bg-white/5" : "bg-[var(--brand-paper)]";
  const unreadDot = isAdmin ? "bg-[var(--brand-gold)]" : "bg-[var(--brand-rust)]";
  const itemBorder = isAdmin ? "border-b border-white/5" : "border-b border-[var(--brand-paper-2)]";
  const itemTitle = isAdmin ? "text-white" : "text-[var(--brand-ink)]";
  const itemBody = isAdmin ? "text-white/60" : "text-[var(--brand-gray)]";
  const itemTime = isAdmin ? "text-white/40" : "text-[var(--brand-gray)]";
  const emptyText = isAdmin ? "text-white/40" : "text-[var(--brand-gray)]";
  // Audit fix P2: removed /70 opacity reductions on both tones. Previously
  // gold/70 on navy = 3.89:1 (fails AA), rust/70 on cream = below threshold.
  // Full tokens give 6.68:1 and 5.9:1 respectively.
  const kindBadge = isAdmin
    ? "text-[10px] uppercase tracking-widest text-[var(--brand-gold)]"
    : "text-[10px] uppercase tracking-[0.18em] text-[var(--brand-rust)] font-bold";

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="relative">
      {/* Bell button */}
      <button
        ref={buttonRef}
        type="button"
        aria-label={
          unreadCount > 0
            ? `Notifications — ${unreadCount} unread`
            : "Notifications"
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={buttonBase}
        style={isAdmin ? {} : { borderColor: "var(--brand-ink)" }}
      >
        {/* Bell SVG — a simple outline bell */}
        <svg
          width="17"
          height="17"
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M10 2a6 6 0 0 1 6 6c0 3.5 1.5 5 1.5 5H2.5S4 11.5 4 8a6 6 0 0 1 6-6z" />
          <path d="M8.3 17a1.94 1.94 0 0 0 3.4 0" />
        </svg>

        {/* Unread badge */}
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className={[
              "absolute -top-0.5 -right-0.5 flex items-center justify-center",
              "min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold leading-none",
              badgeBg,
              badgeText,
            ].join(" ")}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications"
          className={[
            "absolute right-0 top-12 z-50 w-80 shadow-xl",
            panelBg,
            panelBorder,
            panelRadius,
            "overflow-hidden",
          ].join(" ")}
        >
          {/* Panel header */}
          <div
            className={[
              "flex items-center justify-between px-4 py-3",
              headerBorder,
            ].join(" ")}
          >
            <span
              className={[
                "text-[11px] font-bold uppercase tracking-[0.2em]",
                headerText,
              ].join(" ")}
            >
              Notifications
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className={markAllBtn}
              >
                Mark all read
              </button>
            )}
          </div>

          {/* Notification list */}
          <div
            className="max-h-[420px] overflow-y-auto"
            role="list"
            aria-live="polite"
            aria-busy={loading}
          >
            {loading ? (
              <div className={["px-4 py-6 text-sm", emptyText].join(" ")}>
                Loading…
              </div>
            ) : notifications.length === 0 ? (
              <div className={["px-4 py-8 text-sm text-center", emptyText].join(" ")}>
                <p>You&apos;re all caught up.</p>
                <p className="mt-1 text-xs opacity-70">No notifications yet.</p>
              </div>
            ) : (
              notifications.map((n) => {
                const isUnread = !n.read_at;
                return (
                  <div
                    key={n.id}
                    role="listitem"
                    className={[
                      "px-4 py-3 transition-colors",
                      isUnread ? unreadItemBg : "",
                      itemBorder,
                      n.url
                        ? "cursor-pointer hover:opacity-80"
                        : "",
                    ].join(" ")}
                    onClick={() => handleNotificationClick(n)}
                    // keyboard accessibility
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleNotificationClick(n);
                      }
                    }}
                    tabIndex={n.url || isUnread ? 0 : undefined}
                    aria-label={
                      [
                        isUnread ? "Unread: " : "",
                        n.title,
                        n.body ? ` — ${n.body}` : "",
                      ].join("")
                    }
                  >
                    <div className="flex items-start gap-2.5">
                      {/* Unread indicator dot */}
                      <span
                        aria-hidden="true"
                        className={[
                          "mt-[5px] flex-shrink-0 w-1.5 h-1.5 rounded-full",
                          isUnread ? unreadDot : "opacity-0",
                        ].join(" ")}
                      />
                      <div className="flex-1 min-w-0">
                        <div className={["mb-0.5", kindBadge].join(" ")}>
                          {n.kind}
                        </div>
                        <p
                          className={[
                            "text-sm leading-snug",
                            isUnread ? "font-semibold" : "font-medium",
                            itemTitle,
                          ].join(" ")}
                        >
                          {n.title}
                        </p>
                        {n.body && (
                          <p
                            className={[
                              "mt-0.5 text-xs leading-relaxed line-clamp-2",
                              itemBody,
                            ].join(" ")}
                          >
                            {n.body}
                          </p>
                        )}
                        <p
                          className={[
                            "mt-1 text-[11px]",
                            itemTime,
                          ].join(" ")}
                        >
                          {formatRelativeTime(n.created_at)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
