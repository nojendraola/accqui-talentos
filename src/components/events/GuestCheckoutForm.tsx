"use client";

import { LockKeyhole, Minus, Plus } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { currentRewardsPolicyHref } from "@/lib/legal/rewards-policies";
import { guestReserveAction } from "@/app/events/[eventId]/checkout/actions";

function money(pence: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
}

export function GuestCheckoutForm({ eventId, pricingVersion, idempotencyKey, pricePence, available, initialQuantity }: {
  eventId: string;
  pricingVersion?: number;
  idempotencyKey: string;
  pricePence: number;
  available: number;
  initialQuantity: number;
}) {
  const max = Math.max(1, Math.min(10, available));
  const [quantity, setQuantity] = useState(Math.min(max, Math.max(1, initialQuantity)));
  const total = quantity * pricePence;

  return <form action={guestReserveAction} className="market-checkout-form market-checkout-form--flow">
    <input type="hidden" name="eventId" value={eventId} />
    <input type="hidden" name="pricingVersion" value={pricingVersion ?? ""} />
    <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
    <input type="hidden" name="quantity" value={quantity} />

    <div className="market-checkout-form__section-head"><span>1</span><div><h2>Your tickets</h2><p>Standard entry · one person per ticket</p></div></div>
    <div className="market-checkout-ticket">
      <div><strong>Standard ticket</strong><span>{money(pricePence)} each</span></div>
      <div className="market-quantity" aria-label="Ticket quantity">
        <button type="button" aria-label="Remove one ticket" disabled={quantity === 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}><Minus size={16} /></button>
        <output aria-live="polite" aria-label={`${quantity} tickets`}>{quantity}</output>
        <button type="button" aria-label="Add one ticket" disabled={quantity === max} onClick={() => setQuantity((q) => Math.min(max, q + 1))}><Plus size={16} /></button>
      </div>
    </div>

    <div className="market-checkout-form__section-head"><span>2</span><div><h2>Your details</h2><p>We’ll send every ticket in this order to this email.</p></div></div>
    <div className="market-checkout-fields">
      <label>Full name<input required name="fullName" autoComplete="name" minLength={2} maxLength={120} placeholder="Your full name" /></label>
      <label>Email for your tickets<input required name="email" type="email" autoComplete="email" placeholder="you@example.com" /></label>
      <label>Mobile number<input required name="mobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="07700 900000 or +44 7700 900000" pattern="(?:\+|00)?[0-9][0-9 ()-]{7,18}" /></label>
    </div>
    <p className="market-form-help">UK numbers can begin 07 or +44. We use these details for this booking, service messages and ticket delivery.</p>
    <p className="market-form-help">Before continuing, review the <Link href={currentRewardsPolicyHref("terms")}>published terms</Link> and <Link href={currentRewardsPolicyHref("privacy")}>privacy notice</Link>. This booking does not opt you into marketing. Updated <Link href="/legal">Rewards &amp; Events policies</Link>, including <Link href="/refunds">refund information</Link>, are available for review.</p>
    <button className="market-button market-button--ink market-checkout-form__submit" type="submit"><LockKeyhole size={16} aria-hidden /> Continue to payment · {money(total)}</button>
    <p className="market-checkout-form__secure"><LockKeyhole size={14} aria-hidden /> Secure checkout powered by Stripe. Your card details never touch Accqui servers.</p>
  </form>;
}
