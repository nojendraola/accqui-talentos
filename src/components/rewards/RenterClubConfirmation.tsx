"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { declareClubSpend } from "@/app/app/club-actions";
import { clubConfirmationIsLive, clubWhen, type ClubRedemption, type ClubSpendBand, type ClubSpendState } from "@/lib/rewards/renter-club-contract";

const SPEND_LABELS: Record<ClubSpendBand, string> = {
  under_10: "Under £10", "10_24": "£10–24", "25_49": "£25–49", "50_99": "£50–99", "100_plus": "£100 or more",
};

function SpendingFeedback({ redemption }: { redemption: ClubRedemption }) {
  const initial: ClubSpendState = { status: "idle" };
  const [state, action, pending] = useActionState(declareClubSpend, initial);
  // Action forms reset uncontrolled inputs even when the action returns a
  // handled failure. Keep the member's range so a failed save can be retried.
  const [selectedBand, setSelectedBand] = useState<ClubSpendBand | "">(redemption.spendBand ?? "");
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (state.status !== "idle") result.current?.focus(); }, [state]);
  const saved = state.status === "saved" ? state.spendBand : redemption.spendBand;
  return <section className="renter-club__spend" aria-labelledby="club-spend-title">
    <span className="renter-club__eyebrow">Optional, after your visit</span>
    <h2 id="club-spend-title">What did you spend?</h2>
    <p>You can skip this. This is your declared range, not a verified payment amount, and does not change your activation.</p>
    {saved ? <p>Declared range: <strong>{SPEND_LABELS[saved]}</strong></p> : null}
    <form action={action}>
      <input type="hidden" name="redemptionId" value={redemption.id} />
      <label htmlFor="club-spend-band">Spending range</label>
      <select id="club-spend-band" name="spendBand" value={selectedBand} onChange={(event) => setSelectedBand(event.target.value as ClubSpendBand)} required>
        <option value="" disabled>Choose a range (optional)</option>
        {Object.entries(SPEND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button className="renter-club__button renter-club__button--quiet" type="submit" disabled={pending}>{pending ? "Saving…" : "Save optional range"}</button>
    </form>
    {state.status !== "idle" ? <p ref={result} tabIndex={-1} role={state.status === "failed" ? "alert" : "status"}>{state.status === "saved" ? "Your declared range is saved." : state.message}</p> : null}
  </section>;
}

export function RenterClubConfirmation({ redemption, serverNow }: { redemption: ClubRedemption; serverNow: number }) {
  // Match the server render; refresh the clock immediately after hydration and
  // on foreground/resume, so a hidden tab never retains a valid-looking signal.
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1_000);
    const expiryTimer = window.setTimeout(tick, Math.min(2_147_483_647, Math.max(0, Date.parse(redemption.liveUntil) - Date.now())));
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    window.addEventListener("focus", tick);
    return () => { window.clearInterval(timer); window.clearTimeout(expiryTimer); document.removeEventListener("visibilitychange", tick); window.removeEventListener("pageshow", tick); window.removeEventListener("focus", tick); };
  }, [redemption.liveUntil]);
  const live = clubConfirmationIsLive(redemption, now);
  const honoured = redemption.status === "honoured";
  const label = honoured ? "Benefit honoured" : live ? "Live confirmation" : "Live confirmation ended";
  return <div className="renter-club">
    <Link className="rewards-back" href="/app/local-offers">← Local offer history</Link>
    <section className={`renter-club__confirmation${live ? " is-live" : ""}`} aria-labelledby="club-confirmation-title">
      <div className="renter-club__signal" aria-hidden="true"><span /></div>
      <p className="renter-club__state" role="status">{label}</p>
      <span className="renter-club__eyebrow">{redemption.partnerName} · 0 points</span>
      <h1 id="club-confirmation-title">{redemption.offerTitle}</h1>
      <p>{honoured ? "The business has confirmed it honoured this benefit." : live ? "Show this live confirmation to staff. The business has not yet confirmed the benefit was honoured." : "This is a history record, not a live confirmation to use at the till."}</p>
      <dl className="renter-club__facts">
        <div><dt>Reference</dt><dd>{redemption.reference}</dd></div>
        <div><dt>Activated</dt><dd><time dateTime={redemption.activatedAt}>{clubWhen(redemption.activatedAt)}</time></dd></div>
        <div><dt>Live until</dt><dd><time dateTime={redemption.liveUntil}>{clubWhen(redemption.liveUntil)}</time></dd></div>
      </dl>
      <p className="renter-club__disclaimer">The timestamp and reference are not proof of payment. No QR code is needed.</p>
    </section>
    <section className="renter-club__panel"><h2>Terms at activation</h2><p className="renter-club__terms">{redemption.terms}</p></section>
    <SpendingFeedback redemption={redemption} />
    <Link className="renter-club__text-link" href="/app/discover">Discover another local place →</Link>
  </div>;
}
