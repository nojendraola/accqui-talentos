"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { saveMemberConsentAction } from "@/app/app/preferences/actions";
import { memberConsentReturnPath } from "@/lib/rewards/consent-flow";
import {
  createMemberConsentKey, initialMemberConsentDraft, memberConsentPayload,
  memberConsentSaveInputSchema, parseMemberConsentSnapshot,
  type MemberConsentChoices, type MemberConsentMode, type MemberConsentSnapshot,
} from "@/lib/rewards/consent-contract";

export function MemberConsentForm({ mode, snapshot, next }: {
  mode: MemberConsentMode;
  snapshot: MemberConsentSnapshot;
  next?: string;
}) {
  const router = useRouter();
  const id = useId();
  const approved = parseMemberConsentSnapshot(snapshot);
  const initial = approved ? initialMemberConsentDraft(mode, approved) : {
    choices: { termsAccepted: false, privacyAcknowledged: false, marketingEmail: false },
    marketingDecisionMade: false,
  };
  const [choices, setChoices] = useState(initial.choices);
  const [marketingDecisionMade, setMarketingDecisionMade] = useState(initial.marketingDecisionMade);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const inFlight = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const requestKey = useRef(createMemberConsentKey(() => crypto.randomUUID()));

  function fail(message: string) {
    setSaved(false);
    setError(message);
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  function choose(field: keyof MemberConsentChoices, value: boolean) {
    setChoices((current) => ({ ...current, [field]: value }));
    if (field === "marketingEmail") setMarketingDecisionMade(true);
    setError("");
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setSaved(false);
    if (!approved || (mode !== "onboarding" && mode !== "preferences")) {
      fail("Your current documents are unavailable. Refresh the page before saving.");
      return;
    }
    if (mode === "onboarding" && (!choices.termsAccepted || !choices.privacyAcknowledged)) {
      fail("Please accept the Terms and acknowledge the Privacy notice to continue. Promotional email is optional.");
      return;
    }
    if (mode === "onboarding" && approved.choices.marketingEmail && !marketingDecisionMade) {
      fail("Choose whether to keep or stop your existing promotional emails. Either choice lets you continue.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const input = memberConsentSaveInputSchema.parse({
        ...memberConsentPayload(mode, approved.documentSet, choices),
        idempotencyKey: requestKey.current(mode, approved.documentSet, choices),
      });
      // Navigation is not consent receipt content. The action strips and
      // validates it independently; it must not alter the sticky request key.
      const result = await saveMemberConsentAction({ ...input, ...(next === undefined ? {} : { next }) });
      if (result.ok === true) {
        setSaved(true);
        if (result.redirectTo !== undefined) {
          // Shared member-only guard also bounds router.replace: no external,
          // Careers, business, admin or account-deletion destination.
          router.replace(memberConsentReturnPath(result.redirectTo));
        } else router.refresh();
      } else {
        fail("Your choices were not saved. Review the refreshed documents and try again; your selections are kept.");
        // Refresh on conflict; never reset the user's selections from props.
        router.refresh();
      }
    } catch {
      fail("We could not confirm that your choices were saved. Your selections are kept; you can try again.");
      router.refresh();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!approved || (mode !== "onboarding" && mode !== "preferences")) {
    return <p role="alert" className="rent-notice rent-notice--error">Consent preferences are unavailable. Refresh the page before saving.</p>;
  }
  const terms = approved.documents.find((document) => document.purpose === "terms_acceptance")!;
  const privacy = approved.documents.find((document) => document.purpose === "privacy_acknowledgement")!;
  const marketing = approved.documents.find((document) => document.purpose === "promotional_email")!;
  const previousGrant = mode === "onboarding" && approved.choices.marketingEmail;
  const focusClasses = "min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-700";

  return <section className="rewards-rent-upload" aria-labelledby={`${id}-heading`}>
    <div className="rent-upload-intro">
      <span className="rewards-kicker">Your choices</span>
      <h2 id={`${id}-heading`}>{mode === "onboarding" ? "Before you continue" : "Email preferences"}</h2>
      <p>Promotional emails are optional. You can use Rewards without them. Essential account and requested service messages are separate.</p>
    </div>
    {error ? <div ref={errorRef} role="alert" tabIndex={-1} className="rent-error-summary"><strong>Not saved</strong><p>{error}</p></div> : null}
    <form onSubmit={submit} className="mt-6 grid gap-4" aria-busy={busy}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 border-0 p-0">
        <legend className="mb-3 font-semibold">{mode === "onboarding" ? "Terms, privacy and email" : "Optional promotional email"}</legend>
        {mode === "onboarding" ? <>
          <div className={focusClasses}>
            <label className="flex min-h-11 items-start gap-3" htmlFor={`${id}-terms`}>
              <input id={`${id}-terms`} className="mt-1 size-5 shrink-0 accent-blue-700" type="checkbox" required checked={choices.termsAccepted} onChange={(event) => choose("termsAccepted", event.target.checked)} />
              <span>I accept the Terms and conditions.</span>
            </label>
            <Link className="inline-block py-2 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-blue-700" href={terms.href}>{terms.title}</Link>
          </div>
          <div className={focusClasses}>
            <label className="flex min-h-11 items-start gap-3" htmlFor={`${id}-privacy`}>
              <input id={`${id}-privacy`} className="mt-1 size-5 shrink-0 accent-blue-700" type="checkbox" required checked={choices.privacyAcknowledged} aria-describedby={`${id}-privacy-note`} onChange={(event) => choose("privacyAcknowledged", event.target.checked)} />
              <span>I acknowledge the Privacy notice.</span>
            </label>
            <p id={`${id}-privacy-note`} className="text-sm">This acknowledges the notice; it is not blanket consent to processing or marketing.</p>
            <Link className="inline-block py-2 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-blue-700" href={privacy.href}>{privacy.title}</Link>
          </div>
        </> : <p className="text-sm">Read <Link href={terms.href} className="underline">{terms.title}</Link> and <Link href={privacy.href} className="underline">{privacy.title}</Link>. Saving email preferences does not record another Terms acceptance or Privacy acknowledgement.</p>}
        <div className={focusClasses}>
          <label className="flex min-h-11 items-start gap-3" htmlFor={`${id}-marketing`}>
            <input id={`${id}-marketing`} className="mt-1 size-5 shrink-0 accent-blue-700" type="checkbox" checked={choices.marketingEmail} aria-describedby={`${id}-marketing-note`} onChange={(event) => choose("marketingEmail", event.target.checked)} />
            <span>{previousGrant ? "Keep my promotional emails from Accqui." : "Send me promotional emails from Accqui (optional)."}</span>
          </label>
          <p id={`${id}-marketing-note`} className="text-sm">You can change this choice later. Declining does not stop essential service messages or prevent you from continuing.</p>
          <Link className="inline-block py-2 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-blue-700" href={marketing.href}>{marketing.title}</Link>
          {previousGrant ? <div className="mt-2 grid gap-2 text-sm">
            <p>You previously chose promotional emails. Select Keep above, or explicitly choose Stop below; this unticked form alone does not withdraw that choice.</p>
            <button className="rent-button rent-button--quiet" type="button" onClick={() => choose("marketingEmail", false)}>Stop my promotional emails</button>
            {marketingDecisionMade && !saved ? <p role="status">Your selection: {choices.marketingEmail ? "keep promotional emails" : "stop promotional emails"}. It is not saved yet.</p> : null}
          </div> : null}
        </div>
      </fieldset>
      <div className="rent-result__actions">
        <button className="rent-button" type="submit" disabled={busy}>{busy ? "Saving…" : mode === "onboarding" ? "Save choices and continue" : "Save email preference"}</button>
      </div>
      {busy ? <p role="status" aria-live="polite">Saving your choices…</p> : null}
      {saved ? <p role="status" aria-live="polite">Your choices have been saved.</p> : null}
    </form>
  </section>;
}
