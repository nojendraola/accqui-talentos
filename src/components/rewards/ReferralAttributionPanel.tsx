"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { claimReferral } from "@/app/app/referrals/actions";
import {
  referralAttributionShareHref,
  REFERRAL_CODE_LENGTH,
  REFERRAL_CODE_HTML_PATTERN,
  REFERRAL_REWARDS_NOTICE,
  type ReferralClaimState,
  type ReferralSummary,
} from "@/lib/rewards/referral-attribution-contract";

export function ReferralAttributionPanel({ summary, incomingCode, invalidLink, idempotencyKey }: {
  summary: ReferralSummary;
  incomingCode: string;
  invalidLink: boolean;
  idempotencyKey: string;
}) {
  const [code, setCode] = useState(incomingCode);
  const [key, setKey] = useState(idempotencyKey);
  const [copyMessage, setCopyMessage] = useState("");
  const [state, action, pending] = useActionState<ReferralClaimState, FormData>(claimReferral, { status: "idle", message: "" });
  const recorded = state.status === "attributed" || state.status === "already_attributed";
  const shareHref = referralAttributionShareHref(summary.code);

  async function copyLink() {
    try {
      // Browser origin is used only in an explicit clipboard action, never as
      // a server transport origin, credential target or automatic invitation.
      await navigator.clipboard.writeText(new URL(shareHref, window.location.origin).href);
      setCopyMessage("Link copied. Share it yourself with someone you choose.");
    } catch {
      setCopyMessage("Copy is unavailable. Use your browser’s Copy link address on the link above.");
    }
  }

  return <div className="grid gap-6">
    <section className="rewards-evidence-history" aria-labelledby="referral-notice">
      <h2 id="referral-notice">{REFERRAL_REWARDS_NOTICE}</h2>
      <p>Attribution only. Recording a referral does not award points, unlock offers or promise a future reward.</p>
      <p>No emails are sent and no contacts are uploaded.</p>
    </section>
    <section className="rewards-evidence-history" aria-labelledby="referral-share">
      <h2 id="referral-share">Your share link</h2>
      <p>Share this link yourself. Opening it does not record a referral; the recipient must sign in and choose to submit the code.</p>
      <p className="break-all"><a href={shareHref} referrerPolicy="no-referrer">{shareHref}</a></p>
      <button type="button" className="rounded-xl border px-4 py-3 font-semibold" onClick={copyLink}>Copy my share link</button>
      <p role="status">{copyMessage}</p>
      <dl className="mt-4 grid gap-4 sm:grid-cols-3">
        <div><dt>Invited</dt><dd>{summary.invitedCount.toLocaleString("en-GB")}</dd></div>
        <div><dt>Verified</dt><dd>{summary.verifiedCount.toLocaleString("en-GB")}</dd></div>
        <div><dt>Honoured</dt><dd>{summary.honouredCount.toLocaleString("en-GB")}</dd></div>
      </dl>
      <p>Invited counts accepted attributions; verified counts members with verified rent; honoured counts partner-reported honoured benefits, not verified spending.</p>
      <p>Only aggregate counts are shown, not identities. These counts are not reward amounts or a points balance.</p>
    </section>
    <section className="rewards-evidence-history" aria-labelledby="referral-claim">
      <h2 id="referral-claim">Were you invited?</h2>
      {invalidLink ? <p role="alert">This link did not contain one valid referral code. Ask the sender for their share link.</p> : null}
      <p>A code from a link is only prefilled. Select the button below to record it.</p>
      <form action={action} className="grid gap-3">
        <label htmlFor="referral-code">Referral code</label>
        <input id="referral-code" name="code" type="text" required minLength={REFERRAL_CODE_LENGTH} maxLength={REFERRAL_CODE_LENGTH} pattern={REFERRAL_CODE_HTML_PATTERN} autoComplete="off" autoCapitalize="none" spellCheck={false}
          className="min-h-12 rounded-xl border p-3" value={code} disabled={pending || recorded}
          onChange={(event) => { setCode(event.target.value); setKey(crypto.randomUUID()); }} />
        <input type="hidden" name="idempotencyKey" value={key} />
        <p id="referral-claim-note">This records attribution only. No points or offer entitlement will be added.</p>
        <button type="submit" className="min-h-12 rounded-xl border px-4 py-3 font-semibold" aria-describedby="referral-claim-note" disabled={pending || recorded || !code}>
          {pending ? "Recording…" : recorded ? "Attribution recorded" : "Record referral attribution"}
        </button>
        {state.message ? <p role={state.status === "failed" ? "alert" : "status"}>{state.message}</p> : null}
        {state.signInHref ? <Link href={state.signInHref}>Sign in again with this referral code</Link> : null}
      </form>
    </section>
  </div>;
}
