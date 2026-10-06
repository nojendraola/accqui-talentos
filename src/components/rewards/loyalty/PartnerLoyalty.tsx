import Link from "next/link";
import { PartnerLoyaltyEditor } from "./PartnerLoyaltyEditor";
import { PartnerLoyaltySources } from "./PartnerLoyaltySources";
import { LoyaltyUnavailable } from "./MemberLoyalty";
import { loyaltyWhen } from "@/lib/rewards/merchant-loyalty-contract";
import type { PartnerLoyaltyResult } from "@/lib/rewards/merchant-loyalty-partner";

export function PartnerLoyalty({ result, newProgramId }: { result: PartnerLoyaltyResult; newProgramId: string }) {
  if (result.state !== "ready") return <LoyaltyUnavailable code={result.state} partner />;
  const latest = new Map<string, number>();
  for (const { program } of result.items) latest.set(program.programId, Math.max(latest.get(program.programId) ?? 0, program.version));
  return <section className="merchant-loyalty">
    <div className="partner-page-head"><span className="portal-kicker">Merchant loyalty</span><h1>{result.businessName}</h1><p>Review program terms and merchant limits. Member progress comes from qualifying benefits your business confirmed, separately from payment or sales.</p></div>
    <form method="get" action="/partners/portal/loyalty" className="partner-form merchant-loyalty__selector"><label>Business<select name="partner" defaultValue={result.partnerId}>{result.businesses.map(id => <option key={id} value={id}>{id === result.partnerId ? result.businessName : `Business reference ${id}`}</option>)}</select></label><button type="submit">View business</button></form>
    {result.hasMoreBusinesses ? <p>Only the first page of active business assignments is shown.</p> : null}
    <p>Changing terms requires a new version. Existing progress and earned rewards keep their enrolled version. Published versions still require current merchant and Accqui approval when members act.</p>
    <div className="merchant-loyalty__policies">{result.items.length === 0 ? <article><h2>No stored loyalty versions</h2><p>The live service returned no program versions for this business.</p></article> : result.items.map(item => {
      const p = item.program;
      return <article key={`${p.programId}:${p.version}`}>
        <h2>Program version {p.version}</h2><details><summary>Program reference</summary><p>{p.programId}</p><p>Frozen terms fingerprint: {item.termsDigest}</p></details>
        <p className="renter-club__terms">{p.terms}</p>
        <dl className="merchant-loyalty__facts"><div><dt>Qualifying benefits per reward</dt><dd>{p.threshold}</dd></div><div><dt>Per-member reward limit</dt><dd>{p.maxRewardsPerMember}</dd></div><div><dt>Total reward limit</dt><dd>{p.maxRewardsTotal}</dd></div><div><dt>Reward validity</dt><dd>{p.rewardValiditySeconds} seconds, bounded by program end</dd></div></dl>
        <p><time dateTime={p.startsAt}>{loyaltyWhen(p.startsAt)}</time> to <time dateTime={p.endsAt}>{loyaltyWhen(p.endsAt)}</time></p>
        <p>Publication recorded: {item.published ? "Yes" : "No"}. Program enabled in these terms: {p.enabled ? "Yes" : "No"}.</p>
        <p>Merchant review: {item.merchantReview ? `Recorded, valid until ${loyaltyWhen(item.merchantReview.validUntil)}` : "No current review returned"}.</p>
        <p>Accqui review: {item.superAdminReview ? `Recorded, valid until ${loyaltyWhen(item.superAdminReview.validUntil)}` : "No current review returned"}.</p>
        {result.canEdit && p.version === latest.get(p.programId) && p.version < 2_147_483_647 ? <details><summary>Revise terms in a new version</summary><PartnerLoyaltyEditor partnerId={result.partnerId} programId={p.programId} previous={p} offerOptions={result.offerOptions} /></details> : null}
      </article>;
    })}</div>
    {result.canEdit ? <details><summary>Create another program</summary><PartnerLoyaltyEditor partnerId={result.partnerId} programId={newProgramId} offerOptions={result.offerOptions} /></details> : <p>Owner or manager access is required to submit a program and merchant review.</p>}
    <p><Link href="/partners/portal/offers">Review business offers</Link></p>
    <p><Link href="/partners/portal/validate">Confirm a member’s benefit in the existing validation workspace</Link></p>
    <PartnerLoyaltySources partnerId={result.partnerId} sources={result.sources} canEdit={result.canEdit} />
  </section>;
}
