"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useAccountClosureReceipt, type AccountClosureReceipt } from "@/lib/auth/account-closure-receipt";

/**
 * Shown only after this tab's authenticated deletion request answered that the
 * account is closed with steps still finishing. It must not promise that rent
 * documents are deleted, give a timeline, or say sign-in no longer works: when
 * the pending step is the sign-in identity itself, it may still exist.
 */
export const ACCOUNT_CLOSED_PENDING_COPY = {
  heading: "Your Accqui Rewards account is closed.",
  finishing: "A few deletion steps are still finishing and will be completed without you needing to do anything — you don't need to try again.",
  retention: "Rent documents you uploaded are kept under our retention policy (12 months after our decision on each one, longer only for an open dispute, a fraud investigation or a legal requirement); removing them at the end of that period is not yet automatic.",
} as const;

export function AccountClosedPendingView({ homeHref }: { homeHref: string }) {
  return <main className="accqui-route-state">
    <p className="market-kicker">Account and data controls</p><h1>{ACCOUNT_CLOSED_PENDING_COPY.heading}</h1>
    <p>{ACCOUNT_CLOSED_PENDING_COPY.finishing}</p>
    <p>{ACCOUNT_CLOSED_PENDING_COPY.retention}</p>
    <p>Questions: <a href="mailto:support@accqui.com">support@accqui.com</a>.</p>
    <div className="market-actions"><Link className="market-button" href={homeHref}>Return to Accqui</Link><Link className="market-button market-button--line" href="/privacy">Privacy and retention</Link></div>
  </main>;
}

/** Pure selection, for offline rendering: a receipt shows the closure, anything else the page's own copy. */
export function AccountDeletionResultView({ receipt, homeHref, children }: { receipt: AccountClosureReceipt | null; homeHref: string; children?: ReactNode }) {
  return receipt ? <AccountClosedPendingView homeHref={homeHref} /> : <>{children}</>;
}

/** `children` is the non-committal copy shown to anyone who simply visits the URL. */
export function AccountDeletionResult({ homeHref, children }: { homeHref: string; children: ReactNode }) {
  return <AccountDeletionResultView receipt={useAccountClosureReceipt()} homeHref={homeHref}>{children}</AccountDeletionResultView>;
}
