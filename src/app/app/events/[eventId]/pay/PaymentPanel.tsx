"use client";

// The payment step.
//
// NO CARD DETAILS EVER REACH ACCQUI. With a real Stripe key the card fields are
// Stripe's own Payment Element, rendered inside Stripe-hosted iframes: this
// component holds a client secret and a mount point, and there is no input in
// this file that could accept a card number.
//
// Paying calls Stripe.js `confirmPayment` with the mounted Elements. The browser
// never sends an amount (the intent already has one) and never decides the
// outcome: Stripe redirects to the confirmation page, which reads the order
// from the database, and the order settles only when Stripe's webhook reaches
// the booking service.
//
// With the DEVELOPMENT provider there is no Element to mount, so the panel says
// so in those words and offers simulated outcomes instead. It is labelled as a
// simulation everywhere it appears, because a screen that looks like a payment
// form and is not one is the most misleading thing this preview could contain.

import { useEffect, useRef, useState } from "react";
import { CreditCard, Info, Loader2 } from "lucide-react";

type Props = {
  provider: string;
  clientSecret: string | null;
  publishableKey: string | null;
  amountLabel: string;
  returnPath: string;
  simulate?: (outcome: string) => Promise<void>;
  customerFacing?: boolean;
};

declare global {
  interface Window { Stripe?: (key: string) => unknown }
}

export function PaymentPanel({ provider, clientSecret, publishableKey, amountLabel, returnPath, simulate, customerFacing = false }: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const realStripe = provider === "stripe" && Boolean(clientSecret) && Boolean(publishableKey);
  // The initial state is DERIVED, not set from inside the effect: setting state
  // synchronously in an effect triggers a cascading render, and the answer here
  // is knowable at first render anyway.
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "busy">(
    () => (realStripe ? "loading" : "unavailable"));
  const [message, setMessage] = useState<string | null>(null);
  // Card errors (a decline, an incomplete field) are the customer's to fix and
  // are shown beside the form; they are not "the form could not be loaded".
  const [payError, setPayError] = useState<string | null>(null);
  type StripeLike = {
    elements: (options: unknown) => { create: (type: string) => { mount: (element: HTMLElement) => void } };
    confirmPayment: (options: unknown) => Promise<{ error?: { message?: string } }>;
  };
  const stripeRef = useRef<StripeLike | null>(null);
  const elementsRef = useRef<unknown>(null);

  useEffect(() => {
    if (!realStripe) return;
    let cancelled = false;
    // Stripe.js must come from Stripe's own domain. Self-hosting it is
    // explicitly unsupported and would pull Accqui into PCI scope.
    const selector = 'script[src="https://js.stripe.com/v3/"]';
    const existing = document.querySelector<HTMLScriptElement>(selector);
    const script = existing ?? Object.assign(document.createElement("script"), {
      src: "https://js.stripe.com/v3/", async: true,
    });
    const ready = () => {
      if (cancelled || !window.Stripe || !mount.current) return;
      try {
        const stripe = window.Stripe(publishableKey as string) as StripeLike;
        const elements = stripe.elements({ clientSecret });
        elements.create("payment").mount(mount.current);
        stripeRef.current = stripe;
        elementsRef.current = elements;
        setState("ready");
      } catch (error) {
        setState("unavailable");
        setMessage(error instanceof Error ? error.message : "Stripe could not be loaded.");
      }
    };
    if (existing && window.Stripe) ready();
    else script.addEventListener("load", ready);
    if (!existing) document.head.appendChild(script);
    return () => { cancelled = true; script.removeEventListener("load", ready); };
  }, [realStripe, clientSecret, publishableKey]);

  if (provider !== "stripe") {
    return (
      <section className="ev-panel">
        <h2>Payment</h2>
        <div className="ev-banner ev-banner--closed" style={{ marginBottom: 0 }}>
          <Info size={17} aria-hidden />
          <div>
            <b>Simulated payment — there is no card form because no card is involved.</b>{" "}
            This instance has no Stripe key, so the booking service is using its
            development payment provider. Choosing an outcome below sends the same signed
            webhook a real provider would send, through the same signature verification
            and settlement code. <b>Nothing is charged, and this proves nothing about
            Stripe.</b>
          </div>
        </div>
        <p className="ev-note" style={{ marginTop: 12 }}>
          Amount the server computed from your order: <b>{amountLabel}</b>
        </p>
        {simulate ? (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            {["succeeded", "failed", "processing"].map((outcome) => (
              <button
                key={outcome}
                type="button"
                className="ev-cta"
                style={{ border: 0, flex: "1 1 auto", minWidth: 150 }}
                disabled={state === "busy"}
                onClick={async () => {
                  setState("busy");
                  try { await simulate(outcome); } finally { setState("unavailable"); }
                }}
              >
                Simulate {outcome}
              </button>
            ))}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section className={customerFacing ? "market-payment-panel" : "ev-panel"}>
      <h2>{customerFacing ? "Choose how to pay" : "Payment"}</h2>
      <p className={customerFacing ? "market-payment-panel__intro" : "ev-note"} style={{ marginTop: 0 }}>
        <CreditCard size={13} style={{ verticalAlign: -2, marginRight: 5 }} aria-hidden />
        {customerFacing ? `${amountLabel} total. Card and any available wallet options are shown securely by Stripe.` : <>{amountLabel} — card details go directly into Stripe&rsquo;s own fields. Accqui never sees or stores a card number.</>}
      </p>
      <div ref={mount} style={{ minHeight: 120, marginTop: 12 }} />
      {state === "ready" || (state === "busy" && realStripe) ? (
        <>
          {payError ? (
            <p className="ev-note ev-note--error" role="alert" style={{ marginTop: 10 }}>
              {payError} Check the existing order before trying to pay again, or contact support.
            </p>
          ) : null}
          <button
            type="button"
            className={customerFacing ? "market-button market-button--ink market-payment-panel__pay" : "ev-cta"}
            style={{ width: "100%", border: 0, marginTop: 14 }}
            disabled={state === "busy"}
            aria-busy={state === "busy"}
            onClick={async () => {
              const stripe = stripeRef.current;
              if (!stripe || !elementsRef.current) return;
              setState("busy");
              setPayError(null);
              const { error } = await stripe.confirmPayment({
                elements: elementsRef.current,
                confirmParams: { return_url: new URL(returnPath, window.location.origin).toString() },
              });
              // Only reached when Stripe could not redirect: a decline, a
              // validation error, or an authentication the customer abandoned.
              setPayError(error?.message ?? "The payment was not completed.");
              setState("ready");
            }}
          >
            {state === "busy" ? "Processing…" : `Pay ${amountLabel}`}
          </button>
        </>
      ) : null}
      {state === "loading" ? (
        <p className="ev-note">
          <Loader2 size={13} style={{ verticalAlign: -2, marginRight: 5 }} aria-hidden />
          Loading the secure payment form…
        </p>
      ) : null}
      {state === "unavailable" ? (
        <div className="ev-banner ev-banner--closed" style={{ marginTop: 10 }}>
          <Info size={17} aria-hidden />
          <div>
            <b>The payment form could not be loaded.</b>{" "}
            {message ?? (provider === "stripe" && !clientSecret
              ? "This payment could not be resumed from here."
              : !publishableKey
                ? "No Stripe publishable key is configured."
                : "Stripe.js was blocked or is unreachable.")} This does not confirm
            whether a previous payment succeeded. Check the existing order before
            trying to pay again, or contact support.
          </div>
        </div>
      ) : null}
      <p className={customerFacing ? "market-payment-panel__secure" : "ev-note"} style={{ marginTop: 10 }}>
        {customerFacing ? "Your booking is confirmed only after Stripe verifies the payment. We never store your card number." : <>You will return to <code>{returnPath}</code>. Arriving there issues nothing — the order is confirmed only once Stripe tells our server directly, server to server.</>}
      </p>
    </section>
  );
}
