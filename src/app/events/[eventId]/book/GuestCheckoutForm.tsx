"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Mail, Phone, UserRound } from "lucide-react";
import { reserveGuestAction, type GuestCheckoutState } from "./actions";

const initial: GuestCheckoutState = {};

export function GuestCheckoutForm(props: {
  eventId: string;
  quantity: number;
  maxQuantity: number;
  unitPence: number;
  pricingVersion?: number;
}) {
  const [state, action, pending] = useActionState(reserveGuestAction, initial);
  const [quantity, setQuantity] = useState(props.quantity);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const fullNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const mobileRef = useRef<HTMLInputElement>(null);
  const termsRef = useRef<HTMLInputElement>(null);
  const totalLabel = `£${((props.unitPence * quantity) / 100).toFixed(2)}`;

  useEffect(() => {
    if (!state.error) return;

    const firstInvalidField = (
      [
        ["quantity", quantityRef],
        ["fullName", fullNameRef],
        ["email", emailRef],
        ["mobile", mobileRef],
        ["terms", termsRef],
      ] as const
    ).find(([name]) => state.fieldErrors?.[name]);

    (firstInvalidField?.[1].current ?? errorSummaryRef.current)?.focus();
  }, [state]);

  const fieldError = (name: keyof NonNullable<GuestCheckoutState["fieldErrors"]>) => state.fieldErrors?.[name];

  return (
    <form action={action} className="ev-panel ev-guest-form">
      <input type="hidden" name="eventId" value={props.eventId} />
      <label><span>Number of tickets</span><input ref={quantityRef} name="quantity" type="number" inputMode="numeric" required min={1} max={props.maxQuantity} value={quantity} aria-invalid={Boolean(fieldError("quantity"))} aria-describedby={`quantity-help${fieldError("quantity") ? " quantity-error" : ""}`} onChange={(event) => { const value = Number.parseInt(event.target.value, 10); setQuantity(Number.isSafeInteger(value) ? Math.min(Math.max(value, 1), props.maxQuantity) : 1); }} /><small id="quantity-help">Up to {props.maxQuantity} currently available. Final availability is checked when you continue.</small>{fieldError("quantity") ? <small id="quantity-error" className="ev-note--error">{fieldError("quantity")}</small> : null}</label>
      <input type="hidden" name="pricingVersion" value={props.pricingVersion ?? ""} />
      <div className="ev-guest-form__head"><span>Guest checkout</span><h2>Where should we send your tickets?</h2><p>No Accqui account is required.</p></div>
      <label><span><UserRound size={16} aria-hidden /> Full name</span><input ref={fullNameRef} name="fullName" autoComplete="name" required minLength={2} maxLength={120} defaultValue={state.fields?.fullName} aria-invalid={Boolean(fieldError("fullName"))} aria-describedby={fieldError("fullName") ? "full-name-error" : undefined} />{fieldError("fullName") ? <small id="full-name-error" className="ev-note--error">{fieldError("fullName")}</small> : null}</label>
      <label><span><Mail size={16} aria-hidden /> Email address</span><input ref={emailRef} name="email" type="email" inputMode="email" autoComplete="email" required maxLength={320} defaultValue={state.fields?.email} aria-invalid={Boolean(fieldError("email"))} aria-describedby={fieldError("email") ? "email-error" : undefined} />{fieldError("email") ? <small id="email-error" className="ev-note--error">{fieldError("email")}</small> : null}</label>
      <label><span><Phone size={16} aria-hidden /> Mobile number</span><input ref={mobileRef} name="mobile" type="tel" inputMode="tel" autoComplete="tel" required minLength={8} maxLength={25} defaultValue={state.fields?.mobile} aria-invalid={Boolean(fieldError("mobile"))} aria-describedby={`mobile-help${fieldError("mobile") ? " mobile-error" : ""}`} /><small id="mobile-help">Required so we can contact you if there is an urgent change to the event.</small>{fieldError("mobile") ? <small id="mobile-error" className="ev-note--error">{fieldError("mobile")}</small> : null}</label>
      <label className="ev-guest-terms"><input ref={termsRef} name="terms" type="checkbox" value="accepted" required aria-invalid={Boolean(fieldError("terms"))} aria-describedby={fieldError("terms") ? "terms-error" : undefined} /><span>I agree to the event entry conditions and Accqui&rsquo;s <a href="/terms">Terms</a>.</span>{fieldError("terms") ? <small id="terms-error" className="ev-note--error">{fieldError("terms")}</small> : null}</label>
      {state.error ? <div ref={errorSummaryRef} className="ev-note ev-note--error" role="alert" tabIndex={-1}>{state.error}</div> : null}
      <button className="ev-cta" type="submit" disabled={pending} aria-busy={pending}>{pending ? "Reserving tickets…" : `Continue to pay ${totalLabel}`}</button>
      <p className="ev-note">Your contact details are used for this booking and ticket delivery. Card details go directly to Stripe.</p>
    </form>
  );
}
