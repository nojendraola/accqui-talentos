'use client';
import { useState, useSyncExternalStore } from 'react';
import { CreditCheckoutController, type ControllerState } from '@/lib/rewards/credit-integration/controller';
import { createMockCheckoutPort, MOCK_BRANCH, MOCK_SESSION_CODE, MOCK_DECLARATION_ID } from '@/lib/rewards/credit-integration/mock-transport';
import { parsePreviewPence, previewMoney } from '@/lib/rewards/credit-partner/preview';
import styles from './preview.module.css';
export function CreditIntegrationPreview() {
  const [scenario, setScenario] = useState<'ordinary' | 'lost_confirmation'>('ordinary');
  const [controller, setController] = useState(() => makeController('ordinary'));
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const [eligible, setEligible] = useState('20.00'); const [excluded, setExcluded] = useState('0.00'); const [error, setError] = useState('');
  const editable = ['entry', 'preview'].includes(state.phase);
  function edit(field: 'eligible' | 'excluded', value: string) {
    if (!controller.editPurchase()) return;
    if (field === 'eligible') setEligible(value); else setExcluded(value); setError('');
  }
  return <section className={styles.page}>
    <div className="portal-notice"><strong>Integration simulation — no live API</strong><p>Fictional branch/customer only. Request/retry states use an injected local mock. No payment, customer credit or saving is recorded.</p></div>
    <span className="portal-kicker">Typed checkout integration</span><h1>Price, reserve, confirm</h1>
    <p>The real API remains unavailable until reviewed transport, identity scope and feature configuration exist. Ordinary discounts do not need another customer tap; welcome benefits are excluded.</p>
    <label htmlFor="integration-scenario">Local scenario</label><select id="integration-scenario" disabled={!editable} value={scenario} onChange={event => { const next = event.target.value as typeof scenario; setScenario(next); setController(makeController(next)); }}><option value="ordinary">Ordinary confirmation</option><option value="lost_confirmation">Confirmation completed but acknowledgement lost</option></select>
    <div className={styles.columns}><form className={styles.card} onSubmit={event => {
      event.preventDefault(); const food = parsePreviewPence(eligible); const other = parsePreviewPence(excluded);
      if (food === null || other === null) { setError('Enter valid pound amounts with at most two decimals.'); return; }
      void controller.preview({ eligibleSubtotalPence: food, excludedSubtotalPence: other, purchaseTotalPence: food + other }, MOCK_SESSION_CODE, MOCK_DECLARATION_ID);
    }}><h2>Fictional purchase</h2><p>Manual code: {MOCK_SESSION_CODE} · no camera or real customer session</p>
      <label htmlFor="integration-eligible">Eligible subtotal (£)</label><input id="integration-eligible" inputMode="decimal" value={eligible} disabled={!editable} onChange={event => edit('eligible', event.target.value)} />
      <label htmlFor="integration-excluded">Excluded items and fees (£)</label><input id="integration-excluded" inputMode="decimal" value={excluded} disabled={!editable} onChange={event => edit('excluded', event.target.value)} />
      <button type="submit" disabled={!['entry', 'preview_unknown'].includes(state.phase)}>{state.phase === 'preview_unknown' ? 'Retry same preview request' : 'Request simulated preview'}</button>
    </form><CreditIntegrationOutcome state={state} onReserve={() => void controller.reserve()} onConfirm={() => void controller.confirm()} onRecover={() => void controller.checkStatus()} onVoid={() => void controller.void('staff_entry_error')} /></div>
    {error ? <p role="alert">{error}</p> : null}<p role="status" aria-live="polite">{state.message}</p>
    <p>Mock status recovery is a local scenario only. Partner status transport is prepared but not connected. Customer code and purchase declaration creation, app price delivery, cancellation and reconciliation remain unavailable.</p>
    <p>Offer draft persistence, approval and publication endpoints are not implemented. The separate offer dry run does not publish configurations.</p>
  </section>;
}

/** Fixture-renderable staff view; it does not invoke a payment or transport itself. */
export function CreditIntegrationOutcome({ state, onReserve, onConfirm, onRecover, onVoid }: Readonly<{
  state: ControllerState;
  onReserve: () => void;
  onConfirm: () => void;
  onRecover: () => void;
  onVoid: () => void;
}>) {
  return <div className={styles.card}><h2>Price and operation state</h2><p>State: <strong>{state.phase}</strong></p>
    {state.quote ? <><p>Original checkout reference: <strong>{state.quote.checkoutId}</strong></p><dl>
      <div><dt>Bill</dt><dd>{previewMoney(state.quote.purchaseTotalPence)}</dd></div>
      <div><dt>Proposed discount, not yet earned</dt><dd>{previewMoney(state.quote.savingPence)}</dd></div>
      <div><dt>Customer pays business if completed</dt><dd>{previewMoney(state.quote.payablePence)}</dd></div>
    </dl><p>Show this price before the business takes payment. Ordinary discounts need no second customer tap.</p></> : null}
    {state.phase === 'preview' ? <button type="button" onClick={onReserve}>Reserve simulated credit and allocation</button> : null}
    {state.phase === 'reserved' ? <><p>Staff should confirm only after the business has received payment for this checkout.</p><button type="button" onClick={onConfirm}>Payment received — simulate staff confirmation</button></> : null}
    {state.phase === 'confirming' ? <p role="status">Confirming this original checkout. Do not take another payment.</p> : null}
    {state.phase === 'payment_unknown' ? <div role="alert"><p>Confirmation is unverified for this original checkout. Keep its reference. Do not take another payment, start a new purchase, or claim a saving.</p>
      <button type="button" disabled={state.recoveryPending} onClick={onRecover}>{state.recoveryPending ? 'Checking original checkout…' : 'Recover original checkout status'}</button>
    </div> : null}
    {state.receipt ? <p>Original receipt: <strong>{state.receipt.receiptId}</strong> · {state.correction ? 'saving reversed by separate correction' : `${previewMoney(state.receipt.savingPence)} fictional saving confirmed`}</p> : null}
    {state.phase === 'completed' ? <button type="button" onClick={onVoid}>Simulate manager correction</button> : null}
    {state.correction ? <p>Correction {state.correction.correctionId} restored {previewMoney(state.correction.restoredCreditPence)}; original receipt retained.</p> : null}
  </div>;
}
function makeController(scenario: 'ordinary' | 'lost_confirmation') {
  return new CreditCheckoutController(createMockCheckoutPort({ NODE_ENV: process.env.NODE_ENV, ACCQUI_CREDIT_MODEL_PREVIEW: 'true' }, scenario), MOCK_BRANCH, () => 'local-demo');
}
