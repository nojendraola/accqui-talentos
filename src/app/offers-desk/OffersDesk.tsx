"use client";

import { useActionState, useMemo, useState } from "react";
import { Check, Mail, MailX, Search, Ticket, UserPlus, X } from "lucide-react";
import type { DeskRole } from "@/lib/offers-desk/access";
import type { DeskStaff, RecipientRow } from "@/lib/offers-desk/repository";
import {
  grantDesk,
  issueToExistingPerson,
  issueToNewPerson,
  revokeDesk,
  voidDeskVoucher,
  type DeskActionState,
} from "./actions";

export type DeskOfferView = {
  key: string;
  partnerId: string;
  partnerName: string;
  title: string;
  terms: string;
  limit?: number;
  issued: number;
};

const EMPTY: DeskActionState = { ok: false, message: "" };

function left(offer: DeskOfferView): number | undefined {
  return offer.limit === undefined ? undefined : Math.max(0, offer.limit - offer.issued);
}

function Status({ state }: { state: DeskActionState }) {
  if (!state.message) return null;
  return <p className={state.ok ? "desk-status desk-status--ok" : "desk-status desk-status--error"} role="status">{state.message}</p>;
}

function IssuedCodes({ state }: { state: DeskActionState }) {
  if (!state.ok || !state.issued?.length) return null;
  return <div className="desk-codes" aria-live="polite">
    <span>Write on the paper pass</span>
    {state.issued.map((item) => <div key={item.code}><strong>{item.code}</strong><em>{item.partnerName}: {item.offerTitle}</em></div>)}
  </div>;
}

function OfferPicker({ offers, name = "offer", excluded = [] }: { offers: readonly DeskOfferView[]; name?: string; excluded?: readonly string[] }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const partners = useMemo(() => [...new Set(offers.map((offer) => offer.partnerName))], [offers]);
  const selected = offers.filter((offer) => chosen.includes(offer.key));
  return <fieldset className="desk-offers">
    <legend>Offers they get</legend>
    {partners.map((partner) => <div className="desk-offer-group" key={partner}>
      <b>{partner}</b>
      {offers.filter((offer) => offer.partnerName === partner).map((offer) => {
        const remaining = left(offer);
        const full = remaining === 0;
        const already = excluded.includes(offer.key);
        return <label key={offer.key} className={full || already ? "is-disabled" : undefined}>
          <input type="checkbox" name={name} value={offer.key} disabled={full || already}
            checked={chosen.includes(offer.key)}
            onChange={(event) => setChosen((items) => event.target.checked ? [...items, offer.key] : items.filter((item) => item !== offer.key))} />
          <span>{offer.title}</span>
          <small>{already ? "Already given" : remaining === undefined ? "No limit" : full ? "Limit reached" : `${remaining} left of ${offer.limit}`}</small>
        </label>;
      })}
    </div>)}
    {selected.length ? <div className="desk-terms"><span>Terms they are given</span>{selected.map((offer) => <p key={offer.key}><b>{offer.partnerName}, {offer.title}:</b> {offer.terms}</p>)}</div> : null}
  </fieldset>;
}

function NewPerson({ offers, submissionKey }: { offers: readonly DeskOfferView[]; submissionKey: string }) {
  const [state, action, pending] = useActionState(issueToNewPerson, EMPTY);
  // The server always says which key to use next: the same one after a failure
  // (so a retry can never save twice, and what was typed stays), a fresh one
  // after a save. A new key remounts the form, which clears it for the next person.
  const key = state.nextSubmissionKey ?? submissionKey;
  return <section className="desk-card" aria-labelledby="desk-new">
    <h2 id="desk-new"><UserPlus size={20} aria-hidden /> Add a person</h2>
    <p className="desk-hint">Every detail is optional. Vouchers are emailed the moment you save, only if there is an email address and they agreed.</p>
    <form key={key} action={action} className="desk-form">
      <input type="hidden" name="submissionKey" value={key} />
      <div className="desk-fields">
        <label>Name<input name="fullName" autoComplete="off" maxLength={200} /></label>
        <label>Email<input name="email" type="email" inputMode="email" autoComplete="off" maxLength={320} /></label>
        <label>Phone<input name="phone" type="tel" inputMode="tel" autoComplete="off" maxLength={40} /></label>
        <label>Address<input name="address" autoComplete="off" maxLength={500} /></label>
      </div>
      <div className="desk-ticks">
        <label><input type="checkbox" name="spunWheel" /> Spun the wheel</label>
        <label><input type="checkbox" name="gaveFeedback" /> Gave feedback</label>
        <label><input type="checkbox" name="emailConsent" /> Agreed to get their voucher by email</label>
        <label><input type="checkbox" name="marketingConsent" /> Happy to hear about Rent Rewards</label>
      </div>
      <OfferPicker offers={offers} />
      <label className="desk-notes">Notes (optional)<textarea name="notes" rows={2} maxLength={1000} /></label>
      <button className="market-button market-button--ink" type="submit" disabled={pending}>{pending ? "Saving…" : "Save and issue vouchers"}</button>
      <Status state={state} />
      <IssuedCodes state={state} />
    </form>
  </section>;
}

function AddOffer({ person, offers }: { person: RecipientRow; offers: readonly DeskOfferView[] }) {
  const [state, action, pending] = useActionState(issueToExistingPerson, EMPTY);
  const [open, setOpen] = useState(false);
  const held = person.vouchers.filter((voucher) => voucher.status !== "void").map((voucher) => voucher.offerKey);
  if (!open) return <button className="desk-link" type="button" onClick={() => setOpen(true)}>+ Add another offer</button>;
  return <form action={action} className="desk-add">
    <input type="hidden" name="recipientId" value={person.id} />
    <OfferPicker offers={offers} excluded={held} />
    <div className="desk-row">
      <button className="market-button market-button--ink" type="submit" disabled={pending}>{pending ? "Adding…" : "Add and email"}</button>
      <button className="desk-link" type="button" onClick={() => setOpen(false)}>Close</button>
    </div>
    <Status state={state} />
    <IssuedCodes state={state} />
  </form>;
}

function VoidButton({ voucherId }: { voucherId: string }) {
  const [state, action, pending] = useActionState(voidDeskVoucher, EMPTY);
  return <form action={action} className="desk-inline" onSubmit={(event) => { if (!window.confirm("Void this voucher? It will stop counting towards the offer's limit.")) event.preventDefault(); }}>
    <input type="hidden" name="voucherId" value={voucherId} />
    <button className="desk-link desk-link--danger" type="submit" disabled={pending}>Void</button>
    {state.message && !state.ok ? <small className="desk-error">{state.message}</small> : null}
  </form>;
}

const emailLabel: Record<string, string> = { sent: "Emailed", failed: "Email failed", skipped: "Not emailed", not_sent: "Not emailed yet" };

function People({ people, offers, role }: { people: readonly RecipientRow[]; offers: readonly DeskOfferView[]; role: DeskRole }) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((person) => [person.fullName, person.email, person.phone, person.address,
      ...person.vouchers.flatMap((voucher) => [voucher.code, voucher.partnerName, voucher.offerTitle])]
      .some((value) => value?.toLowerCase().includes(q)));
  }, [people, query]);
  return <section className="desk-card" aria-labelledby="desk-people">
    <h2 id="desk-people"><Ticket size={20} aria-hidden /> People and vouchers <small>{people.length}</small></h2>
    <label className="desk-search"><Search size={16} aria-hidden /><span className="sr-only">Search people and vouchers</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, email, phone, voucher or partner" /></label>
    {results.length === 0 ? <p className="desk-hint">{people.length ? "Nobody matches that search." : "Nobody has been added yet."}</p> : <ul className="desk-people">
      {results.map((person) => <li key={person.id}>
        <div className="desk-person">
          <strong>{person.fullName ?? "No name given"}</strong>
          <span>{[person.email, person.phone].filter(Boolean).join(" · ") || "No contact details"}</span>
          {person.address ? <span>{person.address}</span> : null}
          <div className="desk-flags">
            <em className={person.spunWheel ? "is-yes" : undefined}>{person.spunWheel ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />} Wheel</em>
            <em className={person.gaveFeedback ? "is-yes" : undefined}>{person.gaveFeedback ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />} Feedback</em>
            <em className={person.emailConsent ? "is-yes" : undefined}>{person.emailConsent ? <Mail size={12} aria-hidden /> : <MailX size={12} aria-hidden />} Email OK</em>
            <em className={person.marketingConsent ? "is-yes" : undefined}>{person.marketingConsent ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />} Rent Rewards</em>
          </div>
          {person.notes ? <p className="desk-hint">{person.notes}</p> : null}
        </div>
        <ul className="desk-vouchers">{person.vouchers.map((voucher) => <li key={voucher.id} className={voucher.status === "void" ? "is-void" : undefined}>
          <code>{voucher.code}</code>
          <span><b>{voucher.partnerName}</b> {voucher.offerTitle}</span>
          <small>{voucher.status === "void" ? "Void" : emailLabel[voucher.emailStatus] ?? voucher.emailStatus}</small>
          {role === "super_admin" && voucher.status !== "void" ? <VoidButton voucherId={voucher.id} /> : null}
        </li>)}</ul>
        <AddOffer person={person} offers={offers} />
      </li>)}
    </ul>}
  </section>;
}

function Counts({ offers }: { offers: readonly DeskOfferView[] }) {
  return <section className="desk-card" aria-labelledby="desk-counts">
    <h2 id="desk-counts">Offers given</h2>
    <div className="desk-table" role="table" aria-label="Vouchers given per offer">
      {offers.map((offer) => {
        const remaining = left(offer);
        return <div role="row" key={offer.key} className={remaining === 0 ? "is-full" : undefined}>
          <span role="cell"><b>{offer.partnerName}</b> {offer.title}</span>
          <span role="cell">{offer.limit === undefined ? `${offer.issued} given` : `${offer.issued} / ${offer.limit}`}</span>
        </div>;
      })}
    </div>
  </section>;
}

function RevokeButton({ userId }: { userId: string }) {
  const [, action, pending] = useActionState(revokeDesk, EMPTY);
  return <form action={action} className="desk-inline"><input type="hidden" name="userId" value={userId} /><button className="desk-link desk-link--danger" type="submit" disabled={pending}>Remove</button></form>;
}

function Staff({ staff }: { staff: readonly DeskStaff[] }) {
  const [state, action, pending] = useActionState(grantDesk, EMPTY);
  return <section className="desk-card" aria-labelledby="desk-staff">
    <h2 id="desk-staff">Desk staff</h2>
    <p className="desk-hint">Desk access opens this page only, not the rest of admin. The person needs an Accqui account first.</p>
    <form action={action} className="desk-row">
      <label className="desk-grow"><span className="sr-only">Their Accqui account email</span><input name="email" type="email" placeholder="Their Accqui account email" required /></label>
      <button className="market-button market-button--ink" type="submit" disabled={pending}>Give desk access</button>
    </form>
    <Status state={state} />
    {staff.length ? <ul className="desk-staff">{staff.map((member) => <li key={member.userId}><span>{member.email}</span><RevokeButton userId={member.userId} /></li>)}</ul> : <p className="desk-hint">No desk staff yet.</p>}
  </section>;
}

export function OffersDesk({ offers, people, staff, role, submissionKey }: {
  offers: readonly DeskOfferView[];
  people: readonly RecipientRow[];
  staff: readonly DeskStaff[];
  role: DeskRole;
  submissionKey: string;
}) {
  const vouchers = people.reduce((sum, person) => sum + person.vouchers.filter((voucher) => voucher.status !== "void").length, 0);
  const emailed = people.reduce((sum, person) => sum + person.vouchers.filter((voucher) => voucher.emailStatus === "sent").length, 0);
  return <div className="desk-layout">
    <div className="desk-stats">
      <div><strong>{people.length}</strong><span>people</span></div>
      <div><strong>{vouchers}</strong><span>vouchers</span></div>
      <div><strong>{emailed}</strong><span>emailed</span></div>
    </div>
    <NewPerson offers={offers} submissionKey={submissionKey} />
    <People people={people} offers={offers} role={role} />
    <Counts offers={offers} />
    {role === "super_admin" ? <Staff staff={staff} /> : null}
  </div>;
}
