import { useSyncExternalStore } from "react";

// Carries the outcome of an AUTHENTICATED Rewards account deletion from the
// sign-in form to /account-deletion/confirmed in this tab only.
//
// Visiting that URL must never be an erasure receipt: anyone can type or share
// a link, including one with a query parameter. Only the form writes this
// entry, and only after the same-origin deletion endpoint answered with a
// closure. A blocked or empty store falls back to the page's non-committal
// "check your result" copy, which is truthful on its own.
//
// Every confirmed closure leaves a receipt, so the page can say exactly what
// the deletion endpoint reported and nothing more.

const KEY = "accqui:rewards-account-closure";
/** A receipt is for the page reached straight after the deletion, not for later. */
export const ACCOUNT_CLOSURE_RECEIPT_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Every value means the Rewards account IS closed:
 * - `deleted`: the API answered 204, which it sends only after direct
 *   identifiers and the sign-in identity are erased, and this site cleared
 *   its own session cookies.
 * - `cleanup_pending`: the API closed it but an external cleanup step (for
 *   example retained rent documents or a provider retry) is still pending.
 * - `session_not_cleared`: the account was closed but this site could not
 *   clear this browser's session cookies afterwards. Nothing retries that.
 */
export type AccountClosureReceipt = "deleted" | "cleanup_pending" | "session_not_cleared";

export type AccountClosureStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStore(): AccountClosureStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isReceipt(value: unknown): value is AccountClosureReceipt {
  return value === "deleted" || value === "cleanup_pending" || value === "session_not_cleared";
}

/** Records `status` for the confirmation page in this tab; `null` forgets any earlier receipt. */
export function stashAccountClosureReceipt(
  status: AccountClosureReceipt | null,
  store: AccountClosureStore | null = tabStore(),
  now = Date.now(),
): void {
  if (!store) return;
  try {
    if (status === null) store.removeItem(KEY);
    else store.setItem(KEY, JSON.stringify({ status, at: now }));
  } catch {
    // A full or blocked store must never turn a completed closure into an error.
  }
}

/** The fresh receipt left by this tab's deletion, or null. */
export function readAccountClosureReceipt(
  store: AccountClosureStore | null = tabStore(),
  now = Date.now(),
): AccountClosureReceipt | null {
  if (!store) return null;
  try {
    const saved: unknown = JSON.parse(store.getItem(KEY) ?? "null");
    if (!saved || typeof saved !== "object") return null;
    const { status, at } = saved as { status?: unknown; at?: unknown };
    if (!isReceipt(status) || typeof at !== "number") return null;
    if (now - at > ACCOUNT_CLOSURE_RECEIPT_MAX_AGE_MS || at - now > 60_000) return null;
    return status;
  } catch {
    return null;
  }
}

const noSubscription = () => () => {};
const readInTab = () => readAccountClosureReceipt();
const readOnServer = () => null;

/**
 * Hydration-safe: the server render and a hydrating client render both see
 * null (the non-committal copy). A client-side navigation from the sign-in
 * form reads the receipt on its first render.
 */
export function useAccountClosureReceipt(): AccountClosureReceipt | null {
  return useSyncExternalStore(noSubscription, readInTab, readOnServer);
}
