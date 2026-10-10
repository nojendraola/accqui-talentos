"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useAccountClosureReceipt, type AccountClosureReceipt } from "@/lib/auth/account-closure-receipt";

// Shown only after this tab's authenticated deletion request answered with a
// closure; each view says exactly what that answer established. None may
// promise that rent documents are deleted or give a timeline.

const RETENTION = "Rent documents you uploaded are kept under our retention policy (12 months after our decision on each one, longer only for an open dispute, a fraud investigation or a legal requirement); removing them at the end of that period is not yet automatic.";

/** API 204: identifiers and the sign-in identity are erased, and this site cleared its session cookies. */
export const ACCOUNT_DELETED_COPY = {
  heading: "Your Accqui Rewards account is closed and your sign-in has been removed.",
  retention: RETENTION,
} as const;

/**
 * Closed with an external cleanup step still finishing. Must not say sign-in
 * no longer works: when the pending step is the sign-in identity itself, it
 * may still exist.
 */
export const ACCOUNT_CLOSED_PENDING_COPY = {
  heading: "Your Accqui Rewards account is closed.",
  finishing: "A few deletion steps are still finishing and will be completed without you needing to do anything — you don't need to try again.",
  retention: RETENTION,
} as const;

/**
 * Closed, but this site could not clear the browser's session cookies, and
 * nothing retries that. Must not say anything will finish by itself, and must
 * not say sign-in was removed (this can follow a closure that is still finishing).
 */
export const ACCOUNT_SESSION_NOT_CLEARED_COPY = {
  heading: "Your Accqui Rewards account is closed.",
  closed: "Closing your account succeeded, but we couldn't clear this browser's session afterwards, so this browser may still look signed in. You don't need to delete your account again.",
  instructions: "To finish, clear this site's cookies: open your browser's settings, find cookies and site data for this site, and remove them. If you're using a shared or public computer, do this before you leave it.",
  retention: RETENTION,
} as const;

function ClosureView({ homeHref, heading, children }: { homeHref: string; heading: string; children: ReactNode }) {
  return <main className="accqui-route-state">
    <p className="market-kicker">Account and data controls</p><h1>{heading}</h1>
    {children}
    <p>Questions: <a href="mailto:support@accqui.com">support@accqui.com</a>.</p>
    <div className="market-actions"><Link className="market-button" href={homeHref}>Return to Accqui</Link><Link className="market-button market-button--line" href="/privacy">Privacy and retention</Link></div>
  </main>;
}

function ReceiptView({ receipt, homeHref }: { receipt: AccountClosureReceipt; homeHref: string }) {
  if (receipt === "deleted") {
    return <ClosureView homeHref={homeHref} heading={ACCOUNT_DELETED_COPY.heading}>
      <p>{ACCOUNT_DELETED_COPY.retention}</p>
    </ClosureView>;
  }
  if (receipt === "session_not_cleared") {
    return <ClosureView homeHref={homeHref} heading={ACCOUNT_SESSION_NOT_CLEARED_COPY.heading}>
      <p>{ACCOUNT_SESSION_NOT_CLEARED_COPY.closed}</p>
      <p>{ACCOUNT_SESSION_NOT_CLEARED_COPY.instructions}</p>
      <p>{ACCOUNT_SESSION_NOT_CLEARED_COPY.retention}</p>
    </ClosureView>;
  }
  return <ClosureView homeHref={homeHref} heading={ACCOUNT_CLOSED_PENDING_COPY.heading}>
    <p>{ACCOUNT_CLOSED_PENDING_COPY.finishing}</p>
    <p>{ACCOUNT_CLOSED_PENDING_COPY.retention}</p>
  </ClosureView>;
}

/** Pure selection, for offline rendering: a receipt shows its closure, anything else the page's own copy. */
export function AccountDeletionResultView({ receipt, homeHref, children }: { receipt: AccountClosureReceipt | null; homeHref: string; children?: ReactNode }) {
  return receipt ? <ReceiptView receipt={receipt} homeHref={homeHref} /> : <>{children}</>;
}

/** `children` is the non-committal copy shown to anyone who simply visits the URL. */
export function AccountDeletionResult({ homeHref, children }: { homeHref: string; children: ReactNode }) {
  return <AccountDeletionResultView receipt={useAccountClosureReceipt()} homeHref={homeHref}>{children}</AccountDeletionResultView>;
}
