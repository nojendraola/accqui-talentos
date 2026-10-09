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
        <li>Rent documents you uploaded, and the recipient names you entered with them, are not deleted straight away. Our retention policy keeps them for 12 months after our decision on each document, and longer only for an open dispute, a fraud investigation or a legal requirement. Removing them at the end of that period is not yet automatic. To ask about your documents, email <a href="mailto:support@accqui.com">support@accqui.com</a>.</li>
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
