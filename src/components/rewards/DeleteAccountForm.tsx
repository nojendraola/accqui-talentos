"use client";

import { LoaderCircle, TriangleAlert } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { deleteAccountAction, type DeleteAccountState } from "@/app/app/account-actions";

const MESSAGES: Record<string, string> = {
  disabled: "Account deletion from the web isn’t switched on yet. Email hello@accqui.com and we’ll delete it for you.",
  reauthenticate: "For your security, sign out, sign back in, and return here within five minutes to delete your account.",
  business_access: "This login also manages a business on Accqui Rewards. Contact hello@accqui.com so we can transfer or remove that access first.",
  cleanup_pending: "Your account is closed and your points can no longer be used. We’re finishing removing your data—try again in a few minutes to complete it.",
  identity_pending: "Your Rewards data has been deleted. We couldn’t remove your sign-in yet; our team will finish this for you, or email hello@accqui.com.",
  unavailable: "We couldn’t reach the Rewards service. Nothing has been deleted—try again shortly.",
  unauthenticated: "Your session has ended. Sign in again to continue.",
};

export function DeleteAccountForm() {
  const [state, action, pending] = useActionState<DeleteAccountState, FormData>(deleteAccountAction, { status: "idle" });
  const [understood, setUnderstood] = useState(false);
  const alertRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (state.status !== "idle") alertRef.current?.focus(); }, [state]);

  return (
    <section className="delete-account" aria-labelledby="delete-account-title">
      <h2 id="delete-account-title"><TriangleAlert size={20} aria-hidden /> Delete your Rewards account</h2>
      <ul>
        <li>Your points and any unused vouchers are cancelled and can’t be restored.</li>
        <li>Rent documents you uploaded are deleted, along with the recipient names you entered.</li>
        <li>Records of past points movements are kept without your name or email, because we must be able to account for every point.</li>
        <li>Your Accqui Careers account, if you have one, is not affected.</li>
      </ul>
      {state.status !== "idle" ? (
        <div className="rent-notice rent-notice--error" role="alert" tabIndex={-1} ref={alertRef}><p>{MESSAGES[state.status] ?? MESSAGES.unavailable}</p></div>
      ) : null}
      {state.status === "reauthenticate" ? (
        <form action="/auth/signout" method="post"><button type="submit" className="rent-button rent-button--quiet">Sign out to sign back in</button></form>
      ) : null}
      <form action={action}>
        <label className="delete-account__confirm">
          <input type="checkbox" name="confirm" value="delete" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} />
          <span>I understand this permanently deletes my Rewards account and points.</span>
        </label>
        <button type="submit" className="rent-button delete-account__button" disabled={!understood || pending}>
          {pending ? <LoaderCircle className="rewards-check-in__spinner" size={16} aria-hidden /> : null}
          {pending ? "Deleting…" : "Delete my account"}
        </button>
      </form>
    </section>
  );
}
