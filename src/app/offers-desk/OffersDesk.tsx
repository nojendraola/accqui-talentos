"use client";

import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Mail, MailX, Search, Ticket, UserPlus, X } from "lucide-react";
import type { DeskRole } from "@/lib/offers-desk/access";
import { sameContact } from "@/lib/offers-desk/contact";
import type { DeskStaff, RecipientRow } from "@/lib/offers-desk/repository";
import type { DeskStats } from "@/lib/offers-desk/stats";
import { nextRotation, pointAt, segmentArc, wheelOffers } from "@/lib/offers-desk/wheel";
import {
  grantDesk,
  issueToExistingPerson,
  resendPersonVouchers,
  revokeDesk,
  saveAtDesk,
  spinWheel,
  updatePersonDetails,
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
  tint: string;
  ink: string;
};

const EMPTY: DeskActionState = { ok: false, message: "" };
const SPIN_MS = 4800;
const REFRESH_SECONDS = 20;

function left(offer: DeskOfferView): number | undefined {
  return offer.limit === undefined ? undefined : Math.max(0, offer.limit - offer.issued);
}

const held = (person: RecipientRow) => person.vouchers.filter((voucher) => voucher.status !== "void").map((voucher) => voucher.offerKey);

/**
 * Submits a form through its action WITHOUT React's automatic form reset,
 * which runs after every action, failed or not, and would wipe what staff
 * typed. A successful save clears the form by remounting it instead.
 */
function submitWith(dispatch: (data: FormData) => void, extra?: () => Record<string, string>) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    for (const [name, value] of Object.entries(extra?.() ?? {})) data.set(name, value);
    startTransition(() => dispatch(data));
  };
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

function OfferPicker({ offers, chosen, onToggle, excluded = [], won }: {
  offers: readonly DeskOfferView[];
  chosen: readonly string[];
  onToggle: (key: string, checked: boolean) => void;
  excluded?: readonly string[];
  won?: string | undefined;
}) {
  const partners = useMemo(() => [...new Set(offers.map((offer) => offer.partnerName))], [offers]);
  const selected = offers.filter((offer) => chosen.includes(offer.key));
  return <fieldset className="desk-offers">
    <legend>Offers they get</legend>
    {partners.map((partner) => <div className="desk-offer-group" key={partner}>
      <b>{partner}</b>
      {offers.filter((offer) => offer.partnerName === partner).map((offer) => {
        const remaining = left(offer);
        const isChosen = chosen.includes(offer.key);
        const full = remaining === 0;
        const already = excluded.includes(offer.key);
        // A ticked offer stays tickable even if this page's count says full:
        // the wheel picked it from fresher counts, and the save checks again.
        const disabled = already || (full && !isChosen);
        return <label key={offer.key} className={disabled ? "is-disabled" : undefined}>
          <input type="checkbox" name="offer" value={offer.key} disabled={disabled} checked={isChosen && !already}
            onChange={(event) => onToggle(offer.key, event.target.checked)} />
          <span>{offer.title}{won === offer.key ? <em className="desk-won">Won on the wheel</em> : null}</span>
          <small>{already ? "Already given" : remaining === undefined ? "No limit" : full ? "Limit reached" : `${remaining} left of ${offer.limit}`}</small>
        </label>;
      })}
    </div>)}
    {selected.length ? <div className="desk-terms"><span>Terms they are given</span>{selected.map((offer) => <p key={offer.key}><b>{offer.partnerName}, {offer.title}:</b> {offer.terms}</p>)}</div> : null}
  </fieldset>;
}

function wedge(index: number, count: number, radius = 96): string {
  const { start, end } = segmentArc(index, count);
  const a = pointAt(start, radius);
  const b = pointAt(end, radius);
  return `M100 100 L${a.x.toFixed(3)} ${a.y.toFixed(3)} A${radius} ${radius} 0 ${end - start > 180 ? 1 : 0} 1 ${b.x.toFixed(3)} ${b.y.toFixed(3)} Z`;
}

function shorten(name: string, max: number): string {
  return name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name;
}

/**
 * The wheel. The server picks the winner (equal odds across offers with
 * places left) and this only turns the wheel to it. The form is filled on a
 * timer, not on the animation's end event, which never fires when motion is
 * reduced or the tab is in the background.
 */
function SpinWheel({ offers, disabled, onWin }: { offers: readonly DeskOfferView[]; disabled: boolean; onWin: (key: string) => void }) {
  const [spin, setSpin] = useState<{ segments: string[]; winner: string } | null>(null);
  const [rotation, setRotation] = useState(0);
  const [phase, setPhase] = useState<"ready" | "asking" | "spinning" | "landed">("ready");
  const [message, setMessage] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const byKey = useMemo(() => new Map(offers.map((offer) => [offer.key, offer])), [offers]);
  // Once spun, the wheel keeps the segments the server spun, so a background
  // refresh can never redraw it under the pointer mid-spin.
  const segments = spin?.segments ?? wheelOffers(offers).map((offer) => offer.key);
  const count = segments.length;
  const fontSize = Math.min(9, Math.max(5.5, 115 / Math.max(count, 1)));
  const busy = phase === "asking" || phase === "spinning";

  async function start() {
    window.clearTimeout(timer.current);
    setPhase("asking");
    setMessage("");
    const result = await spinWheel().catch(() => ({ ok: false as const, message: "The wheel could not reach the desk. Check the connection and spin again." }));
    if (!result.ok) {
      setPhase("ready");
      setMessage(result.message);
      return;
    }
    const index = result.segments.indexOf(result.winner);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setSpin(result);
    setRotation((current) => nextRotation(current, index, result.segments.length, 6, Math.random() * 0.7 - 0.35));
    setPhase("spinning");
    timer.current = window.setTimeout(() => {
      const offer = byKey.get(result.winner);
      setPhase("landed");
      setMessage(offer ? `${offer.partnerName}: ${offer.title}` : "An offer");
      onWin(result.winner);
    }, reduced ? 0 : SPIN_MS + 120);
  }

  return <div className="desk-wheel">
    <div className="desk-wheel__stage">
      <div className="desk-wheel__disc" style={{ transform: `rotate(${rotation}deg)`, transitionDuration: `${SPIN_MS}ms` }}>
        <svg viewBox="0 0 200 200" aria-hidden focusable="false">
          {count === 0 ? <circle cx="100" cy="100" r="96" fill="#d9dce3" /> : segments.map((key, index) => {
            const offer = byKey.get(key);
            const tint = offer?.tint ?? "#0f111e";
            const middle = segmentArc(index, count).middle;
            return <g key={`${key}-${index}`}>
              {count === 1 ? <circle cx="100" cy="100" r="96" fill={tint} /> : <path d={wedge(index, count)} fill={tint} stroke="#fff" strokeWidth="0.8" />}
              <text x="190" y="100" transform={`rotate(${middle - 90} 100 100)`} textAnchor="end" dominantBaseline="central"
                fontSize={fontSize} fontWeight="800" fill={offer?.ink ?? "#fff"}>{shorten(offer?.partnerName ?? "", 17)}</text>
            </g>;
          })}
          <circle cx="100" cy="100" r="96" fill="none" stroke="#0f111e" strokeWidth="2" />
        </svg>
      </div>
      <span className="desk-wheel__hub" aria-hidden />
      <span className="desk-wheel__pointer" aria-hidden />
    </div>
    <div className="desk-wheel__side">
      <p className="desk-hint">Equal chance for every offer that still has places. Full offers are left off the wheel.</p>
      <button className="market-button market-button--ink" type="button" onClick={start} disabled={disabled || busy || count === 0}>
        {phase === "asking" ? "Spinning…" : phase === "spinning" ? "Spinning…" : phase === "landed" ? "Spin again" : "Spin the wheel"}
      </button>
      <p className={phase === "landed" ? "desk-wheel__result" : "desk-hint"} role="status" aria-live="polite">
        {phase === "landed" ? <>Won <b>{message}</b>. It is ticked in the form below.</> : message || (count === 0 ? "Every offer has reached its limit." : "")}
      </p>
    </div>
  </div>;
}

function DuplicateWarning({ matches, chosen, pending, differentPerson, onDifferentPerson, onAdd, serverSaysDuplicate }: {
  matches: readonly RecipientRow[];
  chosen: readonly string[];
  pending: boolean;
  differentPerson: boolean;
  onDifferentPerson: (value: boolean) => void;
  onAdd: (personId: string) => void;
  serverSaysDuplicate: boolean;
}) {
  if (matches.length === 0 && !serverSaysDuplicate) return null;
  return <div className="desk-duplicate" role="alert">
    <strong>Already on the desk</strong>
    <p>{matches.length ? "This email or phone number is already saved. Add the offers to them instead of saving a second record." : "The desk already has someone with this email or phone. Search for them under People and vouchers."}</p>
    {matches.map((person) => {
      const has = held(person);
      const clash = chosen.filter((key) => has.includes(key));
      const active = person.vouchers.filter((voucher) => voucher.status !== "void");
      return <div className="desk-duplicate__person" key={person.id}>
        <b>{person.fullName ?? "No name given"}</b>
        <span>{[person.email, person.phone].filter(Boolean).join(" · ")}</span>
        {active.length ? <ul>{active.map((voucher) => <li key={voucher.id}><code>{voucher.code}</code> {voucher.partnerName}: {voucher.offerTitle}</li>)}</ul> : <span>No vouchers yet.</span>}
        <small>{person.email && person.emailConsent ? `New vouchers are emailed to ${person.email}.` : "Nothing is emailed: their record has no email agreement. Use Edit details on their card to fix that."}</small>
        {clash.length ? <small className="desk-error">They already have {clash.length === 1 ? "one of the ticked offers" : "some of the ticked offers"}. Untick it, or spin again.</small> : null}
        <button className="market-button market-button--ink" type="button" disabled={pending || chosen.length === 0 || clash.length > 0} onClick={() => onAdd(person.id)}>
          {chosen.length === 0 ? "Tick an offer to add it to them" : `Add the ticked offer${chosen.length === 1 ? "" : "s"} to ${person.fullName ?? "them"}`}
        </button>
      </div>;
    })}
    <label className="desk-duplicate__override"><input type="checkbox" name="differentPerson" checked={differentPerson} onChange={(event) => onDifferentPerson(event.target.checked)} /> This is a different person (for example, family sharing a phone)</label>
  </div>;
}

function NewPersonForm({ submissionKey, offers, people, state, dispatch, pending }: {
  submissionKey: string;
  offers: readonly DeskOfferView[];
  people: readonly RecipientRow[];
  state: DeskActionState;
  dispatch: (data: FormData) => void;
  pending: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [won, setWon] = useState<string | undefined>();
  const [spun, setSpun] = useState(false);
  const [differentPerson, setDifferentPerson] = useState(false);
  const chosen = useMemo(() => (won && !picked.includes(won) ? [...picked, won] : picked), [picked, won]);
  const matches = useMemo(() => people.filter((person) => sameContact({ email, phone }, person)).slice(0, 3), [people, email, phone]);
  const blocked = matches.length > 0 && !differentPerson;

  function toggle(key: string, checked: boolean) {
    if (!checked && key === won) setWon(undefined);
    setPicked((items) => (checked ? [...items.filter((item) => item !== key), key] : items.filter((item) => item !== key)));
  }

  function addToExisting(personId: string) {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    data.set("intent", "existing");
    data.set("recipientId", personId);
    startTransition(() => dispatch(data));
  }

  return <form ref={formRef} className="desk-form" onSubmit={blocked ? (event) => event.preventDefault() : submitWith(dispatch, () => ({ intent: "new" }))}>
    <input type="hidden" name="submissionKey" value={submissionKey} />
    <SpinWheel offers={offers} disabled={pending} onWin={(key) => { setWon(key); setSpun(true); }} />
    <div className="desk-fields">
      <label>Name<input name="fullName" autoComplete="off" maxLength={200} /></label>
      <label>Email<input name="email" type="email" inputMode="email" autoComplete="off" maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label>Phone<input name="phone" type="tel" inputMode="tel" autoComplete="off" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
      <label>Address<input name="address" autoComplete="off" maxLength={500} /></label>
    </div>
    <DuplicateWarning matches={matches} chosen={chosen} pending={pending} differentPerson={differentPerson}
      onDifferentPerson={setDifferentPerson} onAdd={addToExisting} serverSaysDuplicate={Boolean(state.duplicate)} />
    <div className="desk-ticks">
      <label><input type="checkbox" name="spunWheel" checked={spun} onChange={(event) => setSpun(event.target.checked)} /> Spun the wheel</label>
      <label><input type="checkbox" name="gaveFeedback" /> Gave feedback</label>
      <label><input type="checkbox" name="emailConsent" /> Agreed to get their voucher by email</label>
      <label><input type="checkbox" name="marketingConsent" /> Happy to hear about Rent Rewards</label>
    </div>
    <OfferPicker offers={offers} chosen={chosen} onToggle={toggle} won={won} />
    <label className="desk-notes">Notes (optional)<textarea name="notes" rows={2} maxLength={1000} /></label>
    <button className="market-button market-button--ink" type="submit" disabled={pending || blocked}>
      {pending ? "Saving…" : blocked ? "Already on the desk: add to them above" : "Save and issue vouchers"}
    </button>
    <Status state={state} />
    <IssuedCodes state={state} />
  </form>;
}

function NewPerson({ offers, people, submissionKey }: { offers: readonly DeskOfferView[]; people: readonly RecipientRow[]; submissionKey: string }) {
  const [state, dispatch, pending] = useActionState(saveAtDesk, EMPTY);
  // The page hands out a new key on every refresh; following it would remount
  // (and clear) a half-typed form, so the first one is kept. After that the
  // server says which key is next: the same one after a failure (a retry can
  // never save twice, and what was typed stays), a fresh one after a save,
  // which remounts the form, clearing it for the next person.
  const [firstKey] = useState(submissionKey);
  const key = state.nextSubmissionKey ?? firstKey;
  return <section className="desk-card" aria-labelledby="desk-new">
    <h2 id="desk-new"><UserPlus size={20} aria-hidden /> Add a person</h2>
    <p className="desk-hint">Every detail is optional. Vouchers are emailed the moment you save, only if there is an email address and they agreed.</p>
    <NewPersonForm key={key} submissionKey={key} offers={offers} people={people} state={state} dispatch={dispatch} pending={pending} />
  </section>;
}

function AddOffer({ person, offers, onClose }: { person: RecipientRow; offers: readonly DeskOfferView[]; onClose: () => void }) {
  const [state, dispatch, pending] = useActionState(issueToExistingPerson, EMPTY);
  const [picked, setPicked] = useState<string[]>([]);
  const has = held(person);
  return <form onSubmit={submitWith(dispatch)} className="desk-add">
    <input type="hidden" name="recipientId" value={person.id} />
    <OfferPicker offers={offers} excluded={has} chosen={picked.filter((key) => !has.includes(key))}
      onToggle={(key, checked) => setPicked((items) => (checked ? [...items, key] : items.filter((item) => item !== key)))} />
    <div className="desk-row">
      <button className="market-button market-button--ink" type="submit" disabled={pending}>{pending ? "Adding…" : "Add and email"}</button>
      <button className="desk-link" type="button" onClick={onClose}>Close</button>
    </div>
    <Status state={state} />
    <IssuedCodes state={state} />
  </form>;
}

/** A resend key per attempt: kept after a failure so a retry sends once, replaced by the server after a send. */
function useResendKey(state: DeskActionState) {
  const key = useRef<string | null>(null);
  return () => {
    key.current = state.nextResendKey ?? key.current ?? crypto.randomUUID();
    return { resendKey: key.current };
  };
}

function EditPerson({ person, onClose }: { person: RecipientRow; onClose: () => void }) {
  const [state, dispatch, pending] = useActionState(updatePersonDetails, EMPTY);
  const resendKey = useResendKey(state);
  return <form onSubmit={submitWith(dispatch, resendKey)} className="desk-add">
    <input type="hidden" name="recipientId" value={person.id} />
    <div className="desk-fields">
      <label>Name<input name="fullName" autoComplete="off" maxLength={200} defaultValue={person.fullName ?? ""} /></label>
      <label>Email<input name="email" type="email" inputMode="email" autoComplete="off" maxLength={320} defaultValue={person.email ?? ""} /></label>
      <label>Phone<input name="phone" type="tel" inputMode="tel" autoComplete="off" maxLength={40} defaultValue={person.phone ?? ""} /></label>
      <label>Address<input name="address" autoComplete="off" maxLength={500} defaultValue={person.address ?? ""} /></label>
    </div>
    <div className="desk-ticks">
      <label><input type="checkbox" name="emailConsent" defaultChecked={person.emailConsent} /> Agreed to get their voucher by email</label>
      <label><input type="checkbox" name="marketingConsent" defaultChecked={person.marketingConsent} /> Happy to hear about Rent Rewards</label>
    </div>
    <p className="desk-hint">Fixing or adding their email sends their vouchers to the new address straight away.</p>
    <div className="desk-row">
      <button className="market-button market-button--ink" type="submit" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button>
      <button className="desk-link" type="button" onClick={onClose}>Close</button>
    </div>
    <Status state={state} />
  </form>;
}

function ResendButton({ personId }: { personId: string }) {
  const [state, dispatch, pending] = useActionState(resendPersonVouchers, EMPTY);
  const resendKey = useResendKey(state);
  return <form onSubmit={submitWith(dispatch, resendKey)} className="desk-inline">
    <input type="hidden" name="recipientId" value={personId} />
    <button className="desk-link" type="submit" disabled={pending}>{pending ? "Sending…" : "Resend email"}</button>
    {state.message ? <small className={state.ok ? "desk-ok" : "desk-error"}>{state.message}</small> : null}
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

function PersonActions({ person, offers }: { person: RecipientRow; offers: readonly DeskOfferView[] }) {
  const [panel, setPanel] = useState<"none" | "add" | "edit">("none");
  const canResend = Boolean(person.email && person.emailConsent && person.vouchers.some((voucher) => voucher.status === "issued"));
  return <>
    <div className="desk-row desk-actions">
      <button className="desk-link" type="button" aria-expanded={panel === "add"} onClick={() => setPanel(panel === "add" ? "none" : "add")}>+ Add another offer</button>
      <button className="desk-link" type="button" aria-expanded={panel === "edit"} onClick={() => setPanel(panel === "edit" ? "none" : "edit")}>Edit details</button>
      {canResend ? <ResendButton personId={person.id} /> : null}
    </div>
    {panel === "add" ? <AddOffer person={person} offers={offers} onClose={() => setPanel("none")} /> : null}
    {panel === "edit" ? <EditPerson person={person} onClose={() => setPanel("none")} /> : null}
  </>;
}

const emailLabel: Record<string, string> = { sent: "Emailed", failed: "Email failed", skipped: "Not emailed", not_sent: "Not emailed yet" };

function People({ people, offers, role, total }: { people: readonly RecipientRow[]; offers: readonly DeskOfferView[]; role: DeskRole; total: number }) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((person) => [person.fullName, person.email, person.phone, person.address,
      ...person.vouchers.flatMap((voucher) => [voucher.code, voucher.partnerName, voucher.offerTitle])]
      .some((value) => value?.toLowerCase().includes(q)));
  }, [people, query]);
  return <section className="desk-card" aria-labelledby="desk-people">
    <h2 id="desk-people"><Ticket size={20} aria-hidden /> People and vouchers <small>{total}</small></h2>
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
        <PersonActions person={person} offers={offers} />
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

/** Keeps every desk's numbers current: re-reads the page from the server while it is on screen. */
function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) router.refresh();
    }, REFRESH_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}

function StatsBar({ stats }: { stats: DeskStats }) {
  const tiles = [
    { value: stats.people, label: "people served" },
    { value: stats.vouchers, label: "vouchers given" },
    { value: stats.spun, label: "spun the wheel" },
    { value: stats.feedback, label: "gave feedback" },
    { value: stats.emailed, label: "emailed" },
  ];
  return <section className="desk-stats-wrap" aria-label="Desk totals">
    <div className="desk-stats">
      {tiles.map((tile) => <div key={tile.label}><strong>{tile.value.toLocaleString("en-GB")}</strong><span>{tile.label}</span></div>)}
      <div className="desk-stats__top">
        <strong>{stats.topPartner?.name ?? "None yet"}</strong>
        <span>{stats.topPartner ? `most popular, ${stats.topPartner.count} voucher${stats.topPartner.count === 1 ? "" : "s"}` : "most popular partner"}</span>
      </div>
    </div>
    <p className="desk-live"><span aria-hidden /> Live: every desk&apos;s numbers, refreshed every {REFRESH_SECONDS} seconds</p>
  </section>;
}

export function OffersDesk({ offers, people, staff, stats, role, submissionKey }: {
  offers: readonly DeskOfferView[];
  people: readonly RecipientRow[];
  staff: readonly DeskStaff[];
  stats: DeskStats;
  role: DeskRole;
  submissionKey: string;
}) {
  return <div className="desk-layout">
    <LiveRefresh />
    <StatsBar stats={stats} />
    <NewPerson offers={offers} people={people} submissionKey={submissionKey} />
    <People people={people} offers={offers} role={role} total={stats.people} />
    <Counts offers={offers} />
    {role === "super_admin" ? <Staff staff={staff} /> : null}
  </div>;
}
