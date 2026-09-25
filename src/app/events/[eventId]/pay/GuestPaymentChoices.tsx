"use client";

import { useEffect, useRef, useState } from "react";
import { CreditCard, Info, Loader2, ShieldCheck } from "lucide-react";
import { startGuestHostedCheckout, startGuestWalletPayment } from "./actions";

type Props = {
  orderId: string;
  amountPence: number;
  amountLabel: string;
  currency: string;
  publishableKey: string | null;
  returnPath: string;
};

type StripeError = { message?: string };
type ExpressEvent = { paymentFailed?: (details: { reason: string }) => void };
type ExpressElement = {
  mount: (target: HTMLElement) => void;
  unmount: () => void;
  on: (event: string, handler: (value: never) => void) => void;
};
type ElementsLike = {
  create: (type: "expressCheckout", options: unknown) => ExpressElement;
  submit: () => Promise<{ error?: StripeError }>;
};
type StripeLike = {
  elements: (options: unknown) => ElementsLike;
  confirmPayment: (options: unknown) => Promise<{ error?: StripeError }>;
};

function safeMessage(error: unknown) {
  return error instanceof Error ? error.message : "Payment could not be started. Please try again.";
}

/**
 * Guest payment choices.
 *
 * Stripe renders the Apple Pay and Google Pay buttons itself after checking the
 * browser, device, wallet and registered payment domain. Accqui never imitates
 * those brands and never receives wallet or card details.
 */
export function GuestPaymentChoices({
  orderId, amountPence, amountLabel, currency, publishableKey, returnPath,
}: Props) {
  const walletMount = useRef<HTMLDivElement>(null);
  const stripeRef = useRef<StripeLike | null>(null);
  const elementsRef = useRef<ElementsLike | null>(null);
  const [walletState, setWalletState] = useState<"loading" | "available" | "unavailable" | "busy">(
    publishableKey ? "loading" : "unavailable",
  );
  const [hostedBusy, setHostedBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!publishableKey) return;
    let cancelled = false;
    let express: ExpressElement | null = null;
    const selector = 'script[src="https://js.stripe.com/v3/"]';
    const existing = document.querySelector<HTMLScriptElement>(selector);
    const script = existing ?? Object.assign(document.createElement("script"), {
      src: "https://js.stripe.com/v3/", async: true,
    });
    const ready = () => {
      if (cancelled || !window.Stripe || !walletMount.current) return;
      try {
        const stripe = window.Stripe(publishableKey) as StripeLike;
        // Deferred-intent mode lets Stripe check wallet availability before an
        // order-bound PaymentIntent exists. The intent is created only when the
        // customer confirms a wallet, leaving hosted Checkout as a clean second
        // option instead of creating two payable attempts.
        const elements = stripe.elements({
          mode: "payment",
          amount: amountPence,
          currency: currency.toLowerCase(),
          paymentMethodTypes: ["card"],
          captureMethod: "automatic",
          appearance: { theme: "stripe", variables: { borderRadius: "999px" } },
        });
        express = elements.create("expressCheckout", {
          paymentMethods: { applePay: "always", googlePay: "always", link: "never" },
          buttonType: { applePay: "check-out", googlePay: "pay" },
          buttonHeight: 54,
          layout: { maxColumns: 1, maxRows: 2, overflow: "never" },
        });
        // Stripe's documented ready event reports the wallets this exact
        // browser can display. No wallet is advertised before Stripe says so.
        express.on("ready", ((event: {
          availablePaymentMethods?: { applePay?: boolean; googlePay?: boolean } | null;
        }) => {
          if (cancelled) return;
          const methods = event.availablePaymentMethods;
          setWalletState(methods?.applePay || methods?.googlePay ? "available" : "unavailable");
        }) as (value: never) => void);
        express.on("confirm", (async (event: ExpressEvent) => {
          setWalletState("busy");
          setError(null);
          const submitted = await elements.submit();
          if (submitted.error) {
            setError(submitted.error.message ?? "Please check your wallet details and try again.");
            event.paymentFailed?.({ reason: "invalid_payment_data" });
            setWalletState("available");
            return;
          }
          try {
            const session = await startGuestWalletPayment(orderId);
            if (!session.clientSecret) throw new Error("Stripe did not return a secure payment session.");
            const result = await stripe.confirmPayment({
              elements,
              clientSecret: session.clientSecret,
              confirmParams: { return_url: new URL(returnPath, window.location.origin).toString() },
            });
            if (result.error) {
              setError(result.error.message ?? "The wallet payment was not completed.");
              event.paymentFailed?.({ reason: "fail" });
              setWalletState("available");
            }
          } catch (caught) {
            setError(safeMessage(caught));
            event.paymentFailed?.({ reason: "fail" });
            setWalletState("available");
          }
        }) as (value: never) => void);
        express.mount(walletMount.current);
        stripeRef.current = stripe;
        elementsRef.current = elements;
      } catch (caught) {
        setWalletState("unavailable");
        setError(safeMessage(caught));
      }
    };
    if (existing && window.Stripe) ready();
    else script.addEventListener("load", ready);
    if (!existing) document.head.appendChild(script);
    return () => {
      cancelled = true;
      script.removeEventListener("load", ready);
      express?.unmount();
      stripeRef.current = null;
      elementsRef.current = null;
    };
  }, [amountPence, currency, orderId, publishableKey, returnPath]);

  const redirectToHostedCheckout = async () => {
    setHostedBusy(true);
    setError(null);
    try {
      const destination = await startGuestHostedCheckout(orderId);
      window.location.assign(destination);
    } catch (caught) {
      setError(safeMessage(caught));
      setHostedBusy(false);
    }
  };

  return <section className="market-payment-panel market-payment-choices">
    <h2>Choose how to pay</h2>
    <p className="market-payment-panel__intro">
      <ShieldCheck size={14} aria-hidden /> {amountLabel} total. Payment is handled securely by Stripe.
    </p>

    <div className={`market-wallet-choice${walletState === "available" || walletState === "busy" ? " is-visible" : ""}`}>
      <span className="market-payment-choice-label">Fast checkout</span>
      <div ref={walletMount} className="market-wallet-element" />
      {walletState === "loading" ? <p className="market-payment-status"><Loader2 size={14} aria-hidden /> Checking wallets on this device…</p> : null}
    </div>

    <div className="market-payment-divider"><span>or</span></div>
    <button type="button" className="market-hosted-checkout" onClick={redirectToHostedCheckout}
      disabled={hostedBusy || walletState === "busy"} aria-busy={hostedBusy}>
      {hostedBusy ? <><Loader2 size={18} aria-hidden /> Opening Stripe…</> : <><CreditCard size={18} aria-hidden /> Pay securely with Stripe</>}
    </button>
    <p className="market-hosted-note">Use card, Apple Pay, Google Pay or another method Stripe makes available on its secure checkout page.</p>

    {error ? <div className="market-payment-error" role="alert"><Info size={17} aria-hidden /><span>{error} If you already approved a wallet payment, check your confirmation email before trying again or contact support@accqui.com.</span></div> : null}
    {!publishableKey ? <div className="market-payment-error" role="status"><Info size={17} aria-hidden /><span>Direct wallet buttons are unavailable, but secure Stripe checkout is still available.</span></div> : null}
    <p className="market-payment-panel__secure">Your booking is confirmed only after Stripe verifies the payment. Accqui never sees or stores your card or wallet details.</p>
  </section>;
}
