/* eslint-disable @next/next/no-img-element -- Small fixed-size logos from /public, shown at their recorded sizes, as on the partner showcase. */
import "server-only";

import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { findDeskPartner, passDetails } from "@/lib/offers-desk/catalogue";
import { vouchersForEmail, type VoucherRow } from "@/lib/offers-desk/repository";
import "./won-vouchers.css";

// Partner-offer vouchers a person won at an Accqui stand, shown in their Rent
// Rewards portal. Matched ONLY on the email their sign-in provider verified,
// so nobody can see vouchers by typing someone else's address. Any failure
// renders nothing: the rest of the portal must still load.

const VALID = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export async function WonVouchers() {
  let vouchers: VoucherRow[] = [];
  try {
    const current = await currentBrowserIdentity();
    const email = current.ok ? current.identity.verifiedEmail : undefined;
    if (!email) return null;
    vouchers = await vouchersForEmail(email);
  } catch {
    return null;
  }
  if (vouchers.length === 0) return null;
  return <section className="won-vouchers" aria-labelledby="won-vouchers-title">
    <div className="rewards-section-head"><div><span>From the Accqui stand</span><h2 id="won-vouchers-title">You&rsquo;ve won</h2></div></div>
    <div className="won-vouchers__grid">{vouchers.map((voucher) => {
      const logo = findDeskPartner(voucher.partnerId)?.logo;
      const details = passDetails(voucher.offerKey, voucher.terms);
      return <article className="won-pass" key={voucher.id}>
        <header><img className="won-pass__brand" src="/logo-lockup-ink.png" alt="Accqui" width={965} height={268} /><span>Boarding pass &#9992;</span></header>
        <div className="won-pass__route"><div><small>From</small><b>ACV</b></div><div><small>To</small>{logo ? <img className="won-pass__partner-logo" src={logo.src} alt="" width={logo.width} height={logo.height} /> : null}<b>{voucher.partnerName}</b></div></div>
        <dl>
          <div><dt>Discount</dt><dd>{voucher.offerTitle}</dd></div>
          <div><dt>Valid until</dt><dd>{VALID.format(new Date(`${voucher.validUntil}T00:00:00Z`))}</dd></div>
          <div><dt>Voucher no.</dt><dd><code>{voucher.code}</code></dd></div>
          <div><dt>Status</dt><dd>{voucher.status === "redeemed" ? "Used" : "Ready to use"}</dd></div>
        </dl>
        {details?.when ? <p className="won-pass__rule"><b>When:</b> {details.when}</p> : null}
        {details ? <p className="won-pass__rule"><b>Conditions:</b> {details.conditions}</p> : null}
        <p>Show this pass and mention Accqui before you pay.</p>
        <details><summary>Terms</summary><p>{voucher.terms}</p></details>
      </article>;
    })}</div>
  </section>;
}
