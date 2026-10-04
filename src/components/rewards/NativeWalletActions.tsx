"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { requestNativeWalletLink, type NativeWalletState } from "@/app/app/card/actions";

/** Only an enabled boolean crosses the render boundary. No card duplication,
 * browser credential, automatic issuance, navigation or persisted capability. */
export function NativeWalletActions({ enabled = false }: { enabled?: boolean }) {
  const [state, action, pending] = useActionState(async (previous: NativeWalletState, form: FormData): Promise<NativeWalletState> => {
    try { return await requestNativeWalletLink(previous, form); }
    catch { return { status: "failed", message: "The wallet request could not be confirmed. Reload this page; request another link only if you want to try again." }; }
  }, { status: "idle" } as NativeWalletState);
  const [clock, setClock] = useState(0);
  const result = useRef<HTMLDivElement>(null), title = useId();
  const expiry = state.status === "ready" ? Date.parse(state.link.expiresAt) : 0;
  useEffect(() => {
    if (state.status === "idle") return;
    result.current?.focus();
    if (state.status !== "ready") return;
    const update = () => setClock(Date.now());
    const timer = setTimeout(update, Math.max(0, expiry - Date.now()));
    window.addEventListener("focus", update); document.addEventListener("visibilitychange", update);
    return () => { clearTimeout(timer); window.removeEventListener("focus", update); document.removeEventListener("visibilitychange", update); };
  }, [state, expiry]);
  const live = enabled && !pending && state.status === "ready" && Number.isFinite(expiry) && expiry > clock;
  return <section className="renter-club renter-club__panel" aria-labelledby={title}>
    <h2 id={title}>Take your membership with you</h2>
    <p>{enabled ? "Request a short-lived link for your phone’s wallet. Provider availability is checked when you ask; requesting a link does not confirm the pass was added." : "Native wallet passes are not open or configured yet. Your membership card above is unchanged."}</p>
    <form action={action} className="renter-club__actions">
      <button className="renter-club__button" type="submit" name="platform" value="apple" disabled={!enabled || pending}>Request Apple Wallet link</button>
      <button className="renter-club__button renter-club__button--quiet" type="submit" name="platform" value="google" disabled={!enabled || pending}>Request Google Wallet link</button>
    </form>
    <div ref={result} tabIndex={-1} role={state.status === "failed" && !pending ? "alert" : "status"} aria-live="polite">
      {pending ? <p>Requesting a link… Please wait. Nothing has been confirmed yet.</p>
        : state.status === "failed" ? <p>{state.message}</p>
          : state.status === "ready" ? live ? <p>
            <a className="renter-club__text-link" href={state.link.url} rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={(event) => {
              if (Date.now() >= expiry) { event.preventDefault(); setClock(Date.now()); }
            }}>Open {state.link.platform === "apple" ? "Apple" : "Google"} Wallet link</a>
            <br />This private link expires within five minutes. Follow the wallet provider’s instructions to add your pass.
          </p> : <p>The wallet link has expired or is unavailable. Request another only when you are ready.</p> : null}
    </div>
  </section>;
}
