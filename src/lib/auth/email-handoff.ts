import { useSyncExternalStore } from "react";

// Carries the email someone typed (or was invited with) from one auth page to
// the next WITHOUT a URL. Anything in a URL is requested by the browser, and
// Next.js prefetches links as they render and re-render, so an email query
// parameter on the "Forgot?" link sent every partial address to the server as
// the person typed, and recorded it in the request logs. This tab's session
// storage never leaves the browser.

const KEY = "accqui:auth-email";
/** A hand-over is for the next page, not for later: older entries are ignored. */
export const AUTH_EMAIL_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_LENGTH = 254;

export type AuthEmailStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStore(): AuthEmailStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    // Storage can be blocked outright (privacy settings, sandboxed frames).
    return null;
  }
}

/** Remembers `raw` for the next auth page in this tab. Empty input forgets it. */
export function stashAuthEmail(raw: string, store: AuthEmailStore | null = tabStore(), now = Date.now()): void {
  if (!store) return;
  const email = raw.trim();
  try {
    if (!email || email.length > MAX_LENGTH) store.removeItem(KEY);
    else store.setItem(KEY, JSON.stringify({ email, at: now }));
  } catch {
    // Pre-filling is a convenience; a full or blocked store must never break sign-in.
  }
}

/** The email handed over by the previous auth page, or "" when there is none or it is stale. */
export function readAuthEmail(store: AuthEmailStore | null = tabStore(), now = Date.now()): string {
  if (!store) return "";
  try {
    const saved: unknown = JSON.parse(store.getItem(KEY) ?? "null");
    if (!saved || typeof saved !== "object") return "";
    const { email, at } = saved as { email?: unknown; at?: unknown };
    if (typeof email !== "string" || typeof at !== "number") return "";
    if (email.length === 0 || email.length > MAX_LENGTH) return "";
    if (now - at > AUTH_EMAIL_MAX_AGE_MS || at - now > 60_000) return "";
    return email;
  } catch {
    return "";
  }
}

const noSubscription = () => () => {};
const readInTab = () => readAuthEmail();
const readOnServer = () => "";

/**
 * The handed-over email, for pre-filling a form field. Hydration-safe: the
 * server render and the hydrating client render both see "", then the client
 * re-renders with the stored value, so the markup never disagrees.
 */
export function useAuthEmailPrefill(): string {
  return useSyncExternalStore(noSubscription, readInTab, readOnServer);
}
