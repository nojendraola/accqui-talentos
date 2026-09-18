"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { acceptPartnerInvitation } from "@/app/partners/invitations/actions";

const storageKey = "accqui:partner-invitation-token";
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const initialState = { ok: false, code: "idle", message: "" };

export function PartnerInvitationAccept({ signedIn }: { signedIn: boolean }) {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [state, action, pending] = useActionState(acceptPartnerInvitation, initialState);

  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (tokenPattern.test(fragment)) sessionStorage.setItem(storageKey, fragment);
    if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
    const stored = sessionStorage.getItem(storageKey) ?? "";
    const timer = window.setTimeout(() => {
      setToken(tokenPattern.test(stored) ? stored : "");
      setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (state.ok) sessionStorage.removeItem(storageKey);
  }, [state.ok]);

  if (!ready) return <p aria-live="polite">Checking this invitation…</p>;
  if (!token) return <p role="alert">This invitation link is invalid or no longer available.</p>;
  if (!signedIn) return <div className="grid gap-3">
    <p>Sign in with the account Accqui approved for this invitation. Opening this link has not activated access.</p>
    <Link className="play-auth__submit text-center no-underline" href="/auth/signin?next=%2Fpartners%2Finvitations%2Faccept">
      Sign in to review invitation
    </Link>
  </div>;
  if (state.ok) return <div className="grid gap-3" role="status">
    <p>{state.message}</p>
    <Link className="play-auth__submit text-center no-underline" href="/partners/portal">Open partner portal</Link>
  </div>;
  return <form action={action} className="grid gap-4">
    <input type="hidden" name="token" value={token} />
    <p>Accqui will verify this one-time invitation against the same account, business and role in both access systems.</p>
    {state.message && <p role="alert">{state.message}</p>}
    <button className="play-auth__submit" disabled={pending} type="submit">
      {pending ? "Verifying access…" : "Accept partner invitation"}
    </button>
    <p className="text-sm">No points, rewards, payments or settlement settings can be changed by accepting.</p>
  </form>;
}
