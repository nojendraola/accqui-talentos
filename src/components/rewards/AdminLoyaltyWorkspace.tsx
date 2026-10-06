"use client";
import Link from "next/link";
import { useActionState } from "react";
import { loyaltyAdminAction } from "@/app/admin/rewards/loyalty/actions";
import type { AdminLoyaltyActionState, AdminLoyaltyPin, AdminLoyaltyPolicy } from "@/lib/rewards/admin-loyalty";

const initial: AdminLoyaltyActionState = { status: "idle", message: "", reloadRequired: false };
function time(value: string) { return <time dateTime={value}>{new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</time>; }
function reviewStatus(review: AdminLoyaltyPolicy["superAdminReview"], observedAt: number) {
  return !review ? "No recorded review" : Date.parse(review.reviewedAt) > observedAt ? "Review time is in the future · unknown"
    : Date.parse(review.validUntil) <= observedAt ? "Review expired" : "Within recorded review window";
}
function pin(item: AdminLoyaltyPolicy): AdminLoyaltyPin {
  // Browser receives references only; the server re-resolves the complete program.
  return { partnerId: item.program.partnerId, programId: item.program.programId, version: item.program.version,
    termsDigest: item.termsDigest, merchantReviewId: item.merchantReview.id,
    superAdminReviewId: item.superAdminReview?.id ?? null, published: item.published };
}
function Program({ item, observedAt }: { item: AdminLoyaltyPolicy; observedAt: number }) {
  const [state, action, pending] = useActionState(loyaltyAdminAction.bind(null, pin(item)), initial);
  const p = item.program, locked = pending || state.reloadRequired;
  const revoked = !item.published && state.status === "committed" && state.operation === "revoke";
  const current = (r: AdminLoyaltyPolicy["superAdminReview"]) => r !== null && Date.parse(r.reviewedAt) <= observedAt && Date.parse(r.validUntil) > observedAt;
  const publishable = !item.published && !revoked && p.enabled && Date.parse(p.startsAt) <= observedAt && Date.parse(p.endsAt) > observedAt
    && current(item.merchantReview) && current(item.superAdminReview);
  const suffix = `${p.programId}-${p.version}`;
  return <article className="rw-panel min-w-0" aria-labelledby={`program-${suffix}`}>
    <div className="rw-panel-heading flex-wrap gap-3"><div><p className="rw-kicker">Merchant-authored · Version {p.version}</p>
      <h2 id={`program-${suffix}`} className="break-all">Program {p.programId}</h2></div><span className="rw-pill">{item.published ? "Publication recorded" : revoked ? "Revocation confirmed" : "Not published"}</span></div>
    {!item.published && <p className="rw-muted">{revoked ? "Durable revocation acknowledged for this version. Existing vouchers and reward history are preserved." : "Unpublished or previously revoked: the read contract does not expose revocation history."}</p>}
    <Link className="rw-text-link break-all" href={`/admin/rewards/partners?business=${p.partnerId}`}>Business {p.partnerId}</Link>
    <p className="mt-4 whitespace-pre-wrap break-words">{p.terms}</p>
    <dl className="mt-4 grid gap-3 sm:grid-cols-2 text-sm">
      <div><dt className="rw-muted">Qualifying Club offer</dt><dd className="break-all">{p.qualifyingOfferId}</dd></div>
      <div><dt className="rw-muted">Protected reward offer</dt><dd className="break-all">{p.rewardOfferId}</dd></div>
      <div><dt className="rw-muted">Confirmed benefits per reward</dt><dd>{p.threshold}</dd></div>
      <div><dt className="rw-muted">Recorded reward caps</dt><dd>{p.maxRewardsPerMember} per member · {p.maxRewardsTotal} total</dd></div>
      <div><dt className="rw-muted">Reward validity</dt><dd>{p.rewardValiditySeconds} seconds</dd></div>
      <div><dt className="rw-muted">Program switch</dt><dd>{p.enabled ? "Enabled in reviewed version" : "Disabled in reviewed version"}</dd></div>
      <div><dt className="rw-muted">Program starts</dt><dd>{time(p.startsAt)}</dd></div>
      <div><dt className="rw-muted">Program ends</dt><dd>{time(p.endsAt)}</dd></div>
    </dl>
    <details className="mt-4"><summary className="cursor-pointer">Exact fingerprints and source boundaries</summary>
      <dl className="mt-3 text-sm"><dt className="rw-muted">Program digest</dt><dd className="break-all font-mono">{item.termsDigest}</dd>
        <dt className="rw-muted mt-3">Reward offer terms digest</dt><dd className="break-all font-mono">{p.rewardOfferTermsDigest}</dd></dl>
      <p className="rw-muted mt-3">Only business-confirmed Club benefits qualify. Loyalty-issued benefits cannot earn another reward. Refund or revocation blocks unissued rewards and further stamps; closure preserves history and denies new activity and issue. Unknown source state denies qualification.</p>
    </details>
    <div className="mt-5 grid gap-4 sm:grid-cols-2">
      {([['Merchant review', item.merchantReview], ['Super Admin review', item.superAdminReview]] as const).map(([label, r]) => <section key={label} aria-label={label}>
        <h3 className="font-semibold">{label}</h3><p className="rw-muted">{reviewStatus(r, observedAt)}</p>
        {r && <><p className="break-all text-sm">Record {r.id}</p><p className="text-sm">Reviewed {time(r.reviewedAt)}</p><p className="text-sm">Valid until {time(r.validUntil)}</p></>}
      </section>)}
    </div>
    <p className="rw-muted mt-4">Review windows are shown as observed at {time(new Date(observedAt).toISOString())}. A recorded review is not a client-side approval; live role and lifecycle checks remain server-owned.</p>
    {state.message && <p className="rw-notice mt-4" role={state.status === "error" ? "alert" : "status"}>{state.message}</p>}
    {state.reloadRequired && <form action="/admin/rewards/loyalty" method="get"><button type="submit" className="rw-button rw-button-secondary">Reload before another action</button></form>}
    <fieldset disabled={locked} className="mt-5 min-w-0 border-0 p-0" aria-busy={pending}>
      <legend className="font-semibold">Exact version controls</legend>
      <form action={action} className="mt-3 grid gap-3"><fieldset disabled={item.published || revoked} className="grid min-w-0 gap-3 border-0 p-0">
        <input type="hidden" name="operation" value="reviews" />
        <label htmlFor={`expiry-${suffix}`} className="text-sm">Review valid until · UTC (choose explicitly)</label>
        <input id={`expiry-${suffix}`} name="validUntil" type="datetime-local" required step="60" className="w-full min-w-0 rounded-lg border border-slate-300 bg-white p-3" />
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="confirm" required className="mt-1" />I reviewed this exact version, terms, offer fingerprints, caps and source boundaries.</label>
        <button className="rw-button justify-center sm:justify-self-start" type="submit">{pending ? "Awaiting confirmation…" : "Record review"}</button>
      </fieldset></form>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <form action={action} className="grid content-start gap-3"><input type="hidden" name="operation" value="publish" />
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="confirm" required disabled={!publishable} className="mt-1" />Publish only this version with its current recorded reviews.</label>
          <button className="rw-button justify-center" type="submit" disabled={!publishable}>Publish version</button>
          {!publishable && <p className="rw-muted text-sm">Publication requires an unpublished, enabled, in-window program and both in-window reviews. The API checks live authority too.</p>}
        </form>
        <form action={action} className="grid content-start gap-3"><input type="hidden" name="operation" value="revoke" />
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="confirm" required disabled={!item.published} className="mt-1" />Revoke publication; preserve existing vouchers and reward history.</label>
          <button className="rw-button rw-button-secondary justify-center" type="submit" disabled={!item.published}>Revoke publication</button>
        </form>
      </div>
    </fieldset>
  </article>;
}
export function AdminLoyaltyWorkspace({ items, observedAt }: { items: AdminLoyaltyPolicy[]; observedAt: number }) {
  return <div className="grid gap-5" aria-label="Merchant loyalty program versions">{items.map(item => <Program key={`${item.program.programId}:${item.program.version}`} item={item} observedAt={observedAt} />)}</div>;
}
