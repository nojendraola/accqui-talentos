"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import Link from "next/link";
import { exchangeTicketAccess, type TicketAccessState } from "./actions";

const initial: TicketAccessState = {};

export function AccessLinkClient() {
  const [state, action, pending] = useActionState(exchangeTicketAccess, initial);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const values = new URLSearchParams(window.location.hash.slice(1));
    const orderId = values.get("order") ?? "";
    const code = values.get("code") ?? "";
    window.history.replaceState(null, "", window.location.pathname);
    const form = new FormData();
    form.set("orderId", orderId);
    form.set("code", code);
    startTransition(() => action(form));
  }, [action]);

  return <section className="ev-panel ev-access-panel" aria-live="polite">
    <span className="ev-kicker">Private ticket access</span>
    <h1>{pending ? "Opening your tickets…" : state.error ? "Link unavailable" : "Checking your link…"}</h1>
    <p>{state.error ?? "Your private code is being exchanged securely. It can only be used once."}</p>
    {state.error ? <div className="ev-access-panel__actions"><Link className="ev-cta" href="/events">Browse events</Link><a className="ev-cta ev-cta--ghost" href="mailto:support@accqui.com">Contact support</a></div> : null}
  </section>;
}
