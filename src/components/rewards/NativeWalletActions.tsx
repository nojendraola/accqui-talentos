"use client";

import { useActionState, useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { requestNativeWalletLink, type NativeWalletState } from "@/app/app/card/actions";

/** Only an enabled boolean crosses the render boundary. No card duplication,
 * browser credential, automatic issuance, navigation or persisted capability. */
export function NativeWalletActions({ enabled = false }: { enabled?: boolean }) {
  const [clock, setClock] = useState(0);
  const [openedUrls, setOpenedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const opened = useRef(new Set<string>());
  const [state, action, pending] = useActionState(async (previous: NativeWalletState, form: FormData): Promise<NativeWalletState> => {
    try {
      const next = await requestNativeWalletLink(previous, form);
      setClock(Date.now());
      return next;
    }
    catch { return { status: "failed", message: "The wallet request could not be confirmed. Reload this page; request another link only if you want to try again." }; }
  }, { status: "idle" } as NativeWalletState);
  const result = useRef<HTMLDivElement>(null), title = useId();
  const link = useRef<HTMLAnchorElement>(null);
  const expiry = state.status === "ready" ? Date.parse(state.link.expiresAt) : 0;
  useEffect(() => {
    if (state.status === "idle") return;
    result.current?.focus();
    if (state.status !== "ready") return;
    const update = () => {
      const now = Date.now();
      if (now >= expiry && document.activeElement === link.current) result.current?.focus();
      setClock(now);
    };
    const timer = setTimeout(update, Math.max(0, expiry - Date.now()));
    window.addEventListener("focus", update); document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", update);
    return () => { clearTimeout(timer); window.removeEventListener("focus", update); document.removeEventListener("visibilitychange", update); window.removeEventListener("pageshow", update); };
  }, [state, expiry, openedUrls]);
  const handedOff = state.status === "ready" && openedUrls.has(state.link.url);
  const live = enabled && !pending && state.status === "ready" && !handedOff && Number.isFinite(expiry) && expiry > clock;
  const openLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (state.status !== "ready") { event.preventDefault(); return; }
    const now = Date.now();
    if (!live || !Number.isFinite(expiry) || now >= expiry || opened.current.has(state.link.url)) {
      event.preventDefault();
      if (document.activeElement === event.currentTarget) result.current?.focus();
      setClock(now); return;
    }
    // Record the attempt before navigation. Downloads can leave this page open;
    // only the server can determine consumption or the provider confirm adding.
    opened.current.add(state.link.url);
    setOpenedUrls(new Set(opened.current));
  };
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
          : state.status === "ready" ? handedOff ? <p>Opening a link does not confirm your pass was added. Follow the wallet provider’s instructions. Request another link only if you want to try again.</p> : live ? <p>
            <a ref={link} className="renter-club__text-link" href={state.link.url} rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={openLink} onAuxClick={(event) => { if (event.button === 1) openLink(event); }}>Open {state.link.platform === "apple" ? "Apple" : "Google"} Wallet link</a>
            <br />This private link expires within five minutes. Follow the wallet provider’s instructions to add your pass.
          </p> : <p>The wallet link has expired or is unavailable. Request another only when you are ready.</p> : null}
    </div>
  </section>;
}
