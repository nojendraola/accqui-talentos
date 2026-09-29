"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";

export function DeleteAccountForm() {
  const [understood, setUnderstood] = useState(false);

  return (
    <section className="delete-account" aria-labelledby="delete-account-title">
      <h2 id="delete-account-title"><TriangleAlert size={20} aria-hidden /> Delete your Rewards account</h2>
      <ul>
        <li>Your points and any unused vouchers are cancelled and can’t be restored.</li>
        <li>Rent documents you uploaded are deleted, along with the recipient names you entered.</li>
        <li>Records of past points movements are kept without your name or email, because we must be able to account for every point.</li>
        <li>Your Accqui Careers account, if you have one, is not affected.</li>
      </ul>
      <form action="/auth/signin" method="get">
        <input type="hidden" name="reauth" value="1" />
        <input type="hidden" name="intent" value="delete" />
        <label className="delete-account__confirm">
          <input type="checkbox" name="confirm" value="delete" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} />
          <span>I understand this permanently deletes my Rewards account and points.</span>
        </label>
        <button type="submit" className="rent-button delete-account__button" disabled={!understood}>
          Re-authenticate and delete my account
        </button>
      </form>
    </section>
  );
}
