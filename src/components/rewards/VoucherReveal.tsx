"use client";

import { useRouter } from "next/navigation";
import { Eye, LoaderCircle, TimerOff } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { revealVoucher } from "@/app/app/redemption-actions";
import type { RevealActionState } from "@/lib/rewards/redemption-action";

function remaining(expiresAt: string, now: number): number {
  const end = Date.parse(expiresAt);
  return Number.isFinite(end) ? Math.max(0, Math.floor((end - now) / 1000)) : 0;
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function spoken(seconds: number): string {
  if (seconds <= 0) return "The code has expired.";
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"} left to use this code.`;
}

function Countdown({ expiresAt, onExpire }: { expiresAt: string; onExpire: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const left = remaining(expiresAt, now);
  const fired = useRef(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (left === 0 && !fired.current) { fired.current = true; onExpire(); }
  }, [left, onExpire]);
  return (
    <div className="voucher-countdown">
      <span aria-hidden>{left > 0 ? `Expires in ${clock(left)}` : "Expired"}</span>
      <span className="rewards-sr-only" role="status" aria-live="polite">{spoken(left)}</span>
    </div>
  );
}

export function VoucherReveal({ redemptionId, alreadyShown }: { redemptionId: string; alreadyShown: boolean }) {
  const router = useRouter();
  const [state, action, pending] = useActionState<RevealActionState, FormData>(revealVoucher, { status: "idle" });
  // The code whose timer ran out. Keyed by code so a newly shown code is live.
  const [expiredCode, setExpiredCode] = useState<string | null>(null);
  const expired = state.status === "revealed" && expiredCode === state.code;
  const codeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (state.status === "revealed") codeRef.current?.focus();
    if (state.status === "failed" && state.expired) router.refresh();
  }, [state, router]);

  const showing = state.status === "revealed" && !expired;

  return (
    <div className="voucher-reveal">
      {showing ? (
        <div className="voucher-code" tabIndex={-1} ref={codeRef} aria-label={`Voucher code ${state.code.split("").join(" ")}`}>
          <span className="rewards-kicker">Show this to staff</span>
          <strong translate="no">{state.code}</strong>
          <Countdown expiresAt={state.voucherExpiresAt} onExpire={() => { setExpiredCode(state.code); router.refresh(); }} />
          <p>Ask the business to enter this code. It works once, and only while the timer is running. Don’t share it or post a screenshot.</p>
        </div>
      ) : null}

      {expired ? (
        <div className="rent-notice rent-notice--error" role="alert">
          <p><TimerOff size={16} aria-hidden /> That code has expired. If the voucher is still open, you can show a new code.</p>
        </div>
      ) : null}

      {state.status === "failed" ? (
        <div className="rent-notice rent-notice--error" role="alert"><p>{state.message}</p></div>
      ) : null}

      {!showing && !(state.status === "failed" && state.expired) ? (
        <form action={action}>
          <input type="hidden" name="redemptionId" value={redemptionId} />
          <button type="submit" className="rent-button" disabled={pending}>
            {pending ? <LoaderCircle className="rewards-check-in__spinner" size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            {pending ? "Preparing your code…" : alreadyShown || state.status === "revealed" ? "Show a new code" : "Show my code"}
          </button>
          <p className="voucher-hint">{alreadyShown || state.status === "revealed"
            ? "For security, a code is only shown once. Showing a new code cancels the previous one."
            : "Only show the code when you’re at the business—it works for a short time once shown."}</p>
        </form>
      ) : null}
    </div>
  );
}
