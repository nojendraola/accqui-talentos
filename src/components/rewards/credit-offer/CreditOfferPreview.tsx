'use client';

import { useRef, useState } from 'react';
import { FICTIONAL_BRANCHES, initialOfferDraft, offerMoney, publicationRefusal, submitOfferDryRun, type OfferDraft, type OfferVersion } from '@/lib/rewards/credit-offer/preview';
import styles from './preview.module.css';

export function CreditOfferPreview() {
  const nextSequence = useRef(1);
  const [draft, setDraft] = useState<OfferDraft>(initialOfferDraft);
  const [versions, setVersions] = useState<readonly OfferVersion[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  function update<Key extends keyof OfferDraft>(key: Key, value: OfferDraft[Key]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    setErrors([]);
    setNotice('Draft edited. Submitted versions remain unchanged; validate again to create a new local version.');
  }
  return <section className={styles.page}>
    <div className="portal-notice" role="note"><strong>Local dry run — fictional offers only</strong><p>No real partner allocation, terms, approval or publication. Nothing is saved or sent; reload clears this page. Amount inputs are limited to £9,999.99 for this local rehearsal, not a live commercial limit.</p></div>
    <span className="portal-kicker">Partner configuration design</span><h1>Configure an ordinary discount</h1>
    <p>Partner funds the discount. Customer uses the same amount of Accqui credit and pays the remainder directly to the business.</p>
    <div className={styles.columns}>
      <form className={styles.card} onSubmit={event => {
        event.preventDefault();
        const result = submitOfferDryRun(draft, nextSequence.current);
        if (!result.ok) { setErrors(result.errors); setNotice('Draft not submitted. Correct the fields below.'); return; }
        nextSequence.current += 1;
        setVersions(previous => [...previous, result.version]); setErrors([]); setNotice(`${result.version.id} created locally, pending real approval. It cannot be published.`);
      }}>
        <h2>Editable draft</h2>
        <label htmlFor="offer-demo-title">Fictional offer title</label><input id="offer-demo-title" value={draft.title} maxLength={80} placeholder="Example food discount" onChange={event => update('title', event.target.value)} />
        <label htmlFor="offer-demo-kind">Ordinary discount type</label><select id="offer-demo-kind" value={draft.kind} onChange={event => update('kind', event.target.value as OfferDraft['kind'])}><option value="percent">Percentage off</option><option value="fixed">Fixed pounds off</option></select>
        <label htmlFor="offer-demo-value">{draft.kind === 'percent' ? 'Discount percentage (%)' : 'Fixed discount (£)'}</label><input id="offer-demo-value" value={draft.value} inputMode="decimal" maxLength={7} onChange={event => update('value', event.target.value)} />
        <label htmlFor="offer-demo-basis">Qualifying purchase basis</label><select id="offer-demo-basis" value={draft.purchaseBasis} onChange={event => update('purchaseBasis', event.target.value as OfferDraft['purchaseBasis'])}><option value="eligible_subtotal">Eligible subtotal only</option><option value="whole_bill">Whole bill</option></select>
        <small>Eligible subtotal excludes all ineligible items and fees. Staff includes excluded amounts in the bill total. Whole-bill offers include every amount; exclusions require the subtotal option.</small>
        <label htmlFor="offer-demo-minimum">Minimum qualifying purchase (£)</label><input id="offer-demo-minimum" value={draft.minimumPurchase} inputMode="decimal" maxLength={7} onChange={event => update('minimumPurchase', event.target.value)} /><small>Measured against the chosen purchase basis, not an excluded subtotal.</small>
        <label htmlFor="offer-demo-maximum">Maximum saving per purchase (£)</label><input id="offer-demo-maximum" value={draft.maximumSaving} inputMode="decimal" maxLength={7} onChange={event => update('maximumSaving', event.target.value)} /><small>For fixed discounts, enter the same amount as the fixed discount.</small>
        <label className={styles.check}><input type="checkbox" checked={draft.partialCredit} onChange={event => update('partialCredit', event.target.checked)} />Permit a smaller saving when credit is insufficient</label><small>If not permitted, full required credit is needed. Savings can never exceed the qualifying purchase amount.</small>
        <fieldset><legend>Fictional branch scope</legend>{FICTIONAL_BRANCHES.map(branch => <label className={styles.check} key={branch.id}><input type="checkbox" checked={draft.branchIds.includes(branch.id)} onChange={event => update('branchIds', event.target.checked ? [...draft.branchIds, branch.id] : draft.branchIds.filter(id => id !== branch.id))} />{branch.label}</label>)}</fieldset><small>Scope is a rule for this simulated offer, not a grant of access.</small>
        <label htmlFor="offer-demo-allocation">Fictional total partner contribution (£)</label><input id="offer-demo-allocation" value={draft.allocation} inputMode="decimal" maxLength={7} onChange={event => update('allocation', event.target.value)} /><small>Partner absorbs 100% of each discount. Allocation exhaustion prevents new reservations; it does not remove customer credit. No Accqui reimbursement is assumed.</small>
        <button className={styles.primary} type="submit">Validate and snapshot local draft</button>
      </form>
      <div className={styles.card}><h2>Immutable submitted versions</h2><p>These are dry-run snapshots, not approved offers. Editing the form never rewrites an earlier version.</p>
        {versions.length === 0 ? <p>No local version yet. Enter fictional terms to validate them.</p> : <ol className={styles.versions}>{versions.map(version => <li key={version.id}><h3>{version.title} · {version.id}</h3><dl>
          <div><dt>Discount</dt><dd>{version.kind === 'percent' ? `${version.value / 100}%` : offerMoney(version.value)}</dd></div>
          <div><dt>Purchase basis</dt><dd>{version.purchaseBasis === 'whole_bill' ? 'Whole bill' : 'Eligible subtotal'}</dd></div>
          <div><dt>Minimum</dt><dd>{offerMoney(version.minimumPurchasePence)}</dd></div>
          <div><dt>Maximum saving</dt><dd>{offerMoney(version.maximumSavingPence)}</dd></div>
          <div><dt>Partial credit</dt><dd>{version.partialCredit ? 'Permitted' : 'Not permitted'}</dd></div>
          <div><dt>Branch scope</dt><dd>{version.branchIds.map(id => FICTIONAL_BRANCHES.find(branch => branch.id === id)?.label).join(', ')}</dd></div>
          <div><dt>Partner allocation</dt><dd>{offerMoney(version.allocationPence)}</dd></div>
        </dl><strong>Not approved · Not published</strong></li>)}</ol>}
        <button type="button" onClick={() => setNotice(publicationRefusal(versions.at(-1) ?? null))}>Check publication readiness — dry run</button>
        <p>One-use welcomes, products, bundles and loyalty rewards require separate rules and customer consent; they are outside this editor.</p>
      </div>
    </div>
    {errors.length ? <div role="alert"><strong>Draft validation failed</strong><ul>{errors.map(error => <li key={error}>{error}</li>)}</ul></div> : null}
    <p role="status" aria-live="polite">{notice}</p>
  </section>;
}
