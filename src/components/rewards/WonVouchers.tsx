/* eslint-disable @next/next/no-img-element -- Small fixed-size logos from /public, shown at their recorded sizes, as on the partner showcase. */
import "server-only";

import Link from "next/link";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { findDeskPartner, passDetails } from "@/lib/offers-desk/catalogue";
import { vouchersForEmail, type VoucherRow } from "@/lib/offers-desk/repository";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { getRenterClubStatus } from "@/lib/rewards/renter-club-transport";
import { hasOriginalVoucherTerms } from "@/lib/rewards/legacy-voucher-policy";
import "./won-vouchers.css";

// Partner-offer vouchers a person won at an Accqui stand, shown in their Rent
// Rewards portal. Matched ONLY on the email their sign-in provider verified,
// so nobody can see vouchers by typing someone else's address. Any failure
// renders nothing: the rest of the portal must still load.

const VALID = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export async function WonVouchers() {
  let vouchers: VoucherRow[] = [];
  let blocked: "unavailable" | "unverified" | undefined;
  try {
    const current = await currentBrowserIdentity();
    const email = current.ok ? current.identity.verifiedEmail : undefined;
    if (!email) return null;
    if (isRenterClubEnabled()) {
      try { if (!(await getRenterClubStatus()).rentVerified) blocked = "unverified"; }
      catch { blocked = "unavailable"; }
    }
    // This backend route independently enforces exact email ownership and the
    // issue boundary. An unavailable status read never grants NEW offer access,
    // but must not withdraw original passes when that owned read succeeds.
    vouchers = await vouchersForEmail(email);
    if (blocked) vouchers = vouchers.filter((voucher) => hasOriginalVoucherTerms(voucher.issuedAt));
  } catch {
    blocked = "unavailable";
    vouchers = [];
  }
  if (blocked === "unavailable" && vouchers.length === 0) return <section className="won-vouchers won-vouchers__notice" aria-label="Stand vouchers"><h2>Stand vouchers</h2><p>Voucher access is temporarily unavailable. Please try again shortly.</p></section>;
  if (blocked === "unverified" && vouchers.length === 0) return <section className="won-vouchers won-vouchers__notice" aria-label="Stand vouchers"><h2>Verify rent to unlock new offers</h2><p>New offer redemption requires verified rent. Existing stand vouchers keep their original terms.</p><Link href="/app/rent">Verify your rent</Link></section>;
  if (vouchers.length === 0) return null;
  return <section className="won-vouchers" aria-labelledby="won-vouchers-title">
    <div className="rewards-section-head"><div><span>From the Accqui stand</span><h2 id="won-vouchers-title">Your vouchers</h2></div></div>
    {blocked === "unverified" ? <p>These existing vouchers keep their original terms. Verify rent to unlock new offers.</p> : null}
    {blocked === "unavailable" ? <p>Current rent status is temporarily unavailable. These existing vouchers keep their original terms; new offer access has not been granted.</p> : null}
    <div className="won-vouchers__grid">{vouchers.map((voucher) => {
      const logo = findDeskPartner(voucher.partnerId)?.logo;
      const details = passDetails(voucher.offerKey, voucher.terms);
      return <article className="won-pass" key={voucher.id}>
        <header><img className="won-pass__brand" src="/accqui-logo.svg" alt="Accqui" width={490} height={154} /><span className={voucher.status === "redeemed" ? "won-pass__status is-used" : "won-pass__status"}>{voucher.status === "redeemed" ? "Used" : "Ready to use"}</span></header>
        <div className="won-pass__route"><h3>{voucher.partnerName}</h3>{logo ? <img className="won-pass__partner-logo" src={logo.src} alt="" width={logo.width} height={logo.height} /> : null}</div>
        <p className="won-pass__offer">{voucher.offerTitle}</p>
        <dl>
          <div><dt>Voucher code</dt><dd><code>{voucher.code}</code></dd></div>
          <div><dt>Valid until</dt><dd>{VALID.format(new Date(`${voucher.validUntil}T00:00:00Z`))}</dd></div>
        </dl>
        {details?.when ? <p className="won-pass__rule"><b>When:</b> {details.when}</p> : null}
        <p>{voucher.status === "redeemed" ? "Already used. Kept here for your records." : "Show staff. Mention Accqui before you pay."}</p>
        <details><summary>Terms and conditions</summary>{details ? <p><b>Conditions:</b> {details.conditions}</p> : null}<p>{voucher.terms}</p></details>
      </article>;
    })}</div>
  </section>;
}
