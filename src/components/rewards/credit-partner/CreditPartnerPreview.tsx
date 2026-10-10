'use client';

import { useReducer } from 'react';
import { ScanLine } from 'lucide-react';
import { DEMO_CODE, initialPreviewState, previewMoney, previewReducer } from '@/lib/rewards/credit-partner/preview';
import styles from './preview.module.css';

export function CreditPartnerPreview() {
  const [state, dispatch] = useReducer(previewReducer, initialPreviewState);
  const terminal = ['completed', 'cancelled', 'corrected'].includes(state.status);
  const shown = state.receipt ?? state.quote;
  return <section className={styles.page}>
    <div className="portal-notice" role="note"><strong>Simulation preview — fictional partner and customer</strong><p>No live scanning, customer information, payment, credit or savings. All actions stay in this page and disappear on reload.</p></div>
    <span className="portal-kicker">Checkout design</span><h1>Scan. Preview. Confirm.</h1>
    <p>Sample Café · fictional branch · approved-model sample: 10% off eligible food.</p>
    <p>Changing a branch in a future checkout will require server authorization. This fixture grants no staff permissions.</p>
    <div className={styles.columns}>
      <form className={styles.card} onSubmit={event => { event.preventDefault(); dispatch({ type: 'preview' }); }}>
        <h2>Purchase entry</h2>
        <div className={styles.scanner}><ScanLine aria-hidden="true" size={32} /><span>QR placeholder — camera is not connected</span></div>
        <label htmlFor="credit-demo-code">Fictional customer code</label>
        <input id="credit-demo-code" value={state.code} maxLength={20} disabled={terminal} autoComplete="off" onChange={event => dispatch({ type: 'edit', field: 'code', value: event.target.value })} />
        <small>Use {DEMO_CODE}; never enter a real customer code.</small>
        <label htmlFor="credit-demo-eligible">Eligible food subtotal (£)</label>
        <input id="credit-demo-eligible" inputMode="decimal" value={state.eligible} maxLength={7} disabled={terminal} onChange={event => dispatch({ type: 'edit', field: 'eligible', value: event.target.value })} />
        <label htmlFor="credit-demo-excluded">Excluded subtotal (£)</label>
        <input id="credit-demo-excluded" inputMode="decimal" value={state.excluded} maxLength={7} disabled={terminal} onChange={event => dispatch({ type: 'edit', field: 'excluded', value: event.target.value })} />
        <small>Include every other bill amount here, including excluded drinks and fees. The preview totals both subtotals. You do not need to recreate the receipt.</small>
        <button className={styles.primary} type="submit" disabled={terminal}>Create simulated price preview</button>
      </form>
      <div className={styles.card}>
        <h2>{state.receipt ? 'Simulated receipt' : 'Customer-visible price preview'}</h2>
        {shown ? <><dl className={styles.amounts}>
          <div><dt>Purchase total</dt><dd>{previewMoney(shown.totalPence)}</dd></div>
          <div><dt>Eligible food</dt><dd>{previewMoney(shown.eligiblePence)}</dd></div>
          <div><dt>Excluded amount</dt><dd>{previewMoney(shown.excludedPence)}</dd></div>
          <div><dt>Credit used / saving</dt><dd>{previewMoney(shown.savingPence)}</dd></div>
          <div className={styles.pay}><dt>Customer pays the business</dt><dd>{previewMoney(shown.payablePence)}</dd></div>
        </dl><p>Reference: <strong>{shown.reference}</strong></p>
        {state.status === 'preview' ? <><p>Show this price before payment. Ordinary discounts need no extra customer tap. Real prices and reservations will come from the server.</p><button className={styles.primary} type="button" onClick={() => dispatch({ type: 'complete', reference: shown.reference, revision: shown.revision })}>Payment received — simulate only</button></> : null}
        {state.receipt ? <p>Fictional balance: {previewMoney(state.status === 'corrected' ? 5000 : 5000 - shown.savingPence)} · fictional saving: {previewMoney(state.status === 'corrected' ? 0 : shown.savingPence)}</p> : null}
        {state.status === 'completed' ? <button type="button" onClick={() => dispatch({ type: 'correct' })}>Preview manager/support void</button> : null}</> : <p>Enter the purchase and create a preview. Sample £20 eligible food → £2 credit used → £18 paid.</p>}
        <p>Welcome and earned rewards are outside this fixture; they require explicit customer consent.</p>
      </div>
    </div>
    <div aria-live="polite" role="status">{state.message}</div>
    <div className={styles.actions}>{!terminal ? <button type="button" onClick={() => dispatch({ type: 'cancel' })}>Cancel simulation</button> : null}<button type="button" onClick={() => dispatch({ type: 'reset' })}>Start a new simulation</button></div>
  </section>;
}
