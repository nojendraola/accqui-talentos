import { CreditClientError, type CheckoutPort, type CheckoutRequest, type Correction, type Operation, type Purchase, type Quote, type Receipt } from './contracts';
import { decodeCorrectionEnvelope, decodeQuoteEnvelope, decodeReceiptEnvelope, decodeStatusEnvelope } from './http-response';
export type ControllerState = {
  phase: 'entry' | 'pricing' | 'preview_unknown' | 'preview' | 'reserving' | 'reserved' | 'confirming' | 'payment_unknown' | 'completed' | 'correcting' | 'corrected' | 'cancelled' | 'cancelling';
  quote: Quote | null; receipt: Receipt | null; correction: Correction | null; message: string; recoveryPending: boolean;
};
const initial: ControllerState = { phase: 'entry', quote: null, receipt: null, correction: null, message: '', recoveryPending: false };
/** Fingerprints describe local intent, not server authorization or a price signature. */
export function operationFingerprint(fields: readonly (string | number)[]) { return JSON.stringify(fields); }
export class CreditCheckoutController {
  private state: ControllerState = initial;
  private listeners = new Set<() => void>();
  private priceRequest: (Purchase & Operation & { sessionCode: string; purchaseDeclarationId: string }) | null = null;
  private operations = new Map<string, Operation>();
  private sequence = 0;
  private reason: string | null = null;
  private paymentMayHaveBeenReceived = false;
  private recoveryInFlight = false;
  constructor(private port: CheckoutPort, private branchId: string, private nonce: () => string) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(next: Partial<ControllerState>) { this.state = { ...this.state, ...next }; for (const listener of this.listeners) listener(); }
  private operation(kind: string, fields: readonly (string | number)[]) {
    const fingerprint = operationFingerprint(fields);
    const existing = this.operations.get(kind);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new CreditClientError('refused', 'changed_operation_intent');
      return existing;
    }
    const operation = { idempotencyKey: `SIM-${this.nonce()}-${++this.sequence}`, fingerprint };
    this.operations.set(kind, operation); return operation;
  }
  private request(kind: string, extra: readonly string[] = []): CheckoutRequest {
    const quote = this.state.quote;
    if (!quote) throw new CreditClientError('refused', 'missing_checkout');
    return { checkoutId: quote.checkoutId, expectedPriceRevision: quote.priceRevision,
      ...this.operation(kind, [quote.checkoutId, quote.priceRevision, this.branchId, ...extra]) };
  }
  private acceptQuote(quote: Quote, expectedState?: Quote['state']) {
    decodeQuoteEnvelope({ quote });
    if (expectedState && quote.state !== expectedState) throw new CreditClientError('uncertain', 'unexpected_checkout_state');
    const amounts = [quote.purchaseTotalPence, quote.eligibleSubtotalPence, quote.excludedSubtotalPence, quote.savingPence, quote.creditRequiredPence, quote.payablePence];
    if (!amounts.every(value => Number.isSafeInteger(value) && value >= 0) || quote.eligibleSubtotalPence + quote.excludedSubtotalPence !== quote.purchaseTotalPence || quote.savingPence !== quote.creditRequiredPence || quote.savingPence > quote.eligibleSubtotalPence || quote.payablePence + quote.savingPence !== quote.purchaseTotalPence) throw new CreditClientError('refused', 'invalid_price_amounts');
    const existing = this.state.quote;
    if (existing && [quote.checkoutId, quote.offerVersionId, quote.priceRevision, quote.savingPence, quote.payablePence].some((value, index) => value !== [existing.checkoutId, existing.offerVersionId, existing.priceRevision, existing.savingPence, existing.payablePence][index])) throw new CreditClientError('refused', 'reserved_price_changed');
    if (quote.branchId !== this.branchId || quote.requiresCustomerConsent !== false) throw new CreditClientError('auth_denied', 'quote_scope_or_consent_mismatch');
    const purchase = this.priceRequest;
    if (!purchase || quote.purchaseTotalPence !== purchase.purchaseTotalPence || quote.eligibleSubtotalPence !== purchase.eligibleSubtotalPence || quote.excludedSubtotalPence !== purchase.excludedSubtotalPence) throw new CreditClientError('refused', 'quote_purchase_mismatch');
  }
  editPurchase(): boolean {
    if (!['entry', 'preview'].includes(this.state.phase)) return false;
    this.priceRequest = null; this.operations.clear(); this.set({ ...initial, message: 'Purchase edited. A fresh server preview is required.' }); return true;
  }
  async preview(purchase: Purchase, sessionCode: string, purchaseDeclarationId: string) {
    if (!['entry', 'preview_unknown'].includes(this.state.phase)) return;
    if (this.port.mode !== 'simulation') { this.set({ message: 'Real credit checkout is not configured.' }); return; }
    if (![purchase.eligibleSubtotalPence, purchase.excludedSubtotalPence, purchase.purchaseTotalPence].every(value => Number.isSafeInteger(value) && value >= 0) || purchase.eligibleSubtotalPence + purchase.excludedSubtotalPence !== purchase.purchaseTotalPence || !sessionCode || !purchaseDeclarationId) { this.set({ message: 'Invalid purchase or customer code.' }); return; }
    const fields = [sessionCode, purchaseDeclarationId, purchase.purchaseTotalPence, purchase.eligibleSubtotalPence, purchase.excludedSubtotalPence];
    if (this.state.phase === 'preview_unknown' && this.priceRequest?.fingerprint !== operationFingerprint(fields)) { this.set({ message: 'Preview is unconfirmed. Retry only the original purchase and code.' }); return; }
    try {
      const operation = this.operation('preview', [sessionCode, purchaseDeclarationId, purchase.purchaseTotalPence, purchase.eligibleSubtotalPence, purchase.excludedSubtotalPence]);
      this.priceRequest = { ...purchase, sessionCode, purchaseDeclarationId, ...operation };
      this.set({ phase: 'pricing', message: '' });
      const quote = await this.port.preview(this.priceRequest); this.acceptQuote(quote, 'preview');
      this.set({ phase: 'preview', quote, message: 'Price preview received; reserve before taking payment.' });
    } catch (error) {
      const uncertain = !(error instanceof CreditClientError) || error.kind === 'uncertain';
      this.set({ phase: uncertain ? 'preview_unknown' : 'entry', message: uncertain ? 'Preview outcome unknown. Retry the same request; do not create another purchase.' : 'Preview refused or unavailable. No payment should be taken.' });
      if (!uncertain) { this.priceRequest = null; this.operations.clear(); }
    }
  }
  async reserve() {
    if (this.state.phase !== 'preview') return;
    const request = this.request('reserve');
    this.set({ phase: 'reserving' });
    try { const quote = await this.port.reserve(request); this.acceptQuote(quote, 'reserved'); this.set({ quote, phase: 'reserved', message: 'Show this price before payment. Customer pays the business normally.' }); }
    catch { this.set({ phase: 'payment_unknown', message: 'Reservation outcome unknown. Keep this checkout reference and check status before payment.' }); }
  }
  async confirm() {
    if (this.state.phase !== 'reserved') return;
    const request = this.request('confirm');
    this.paymentMayHaveBeenReceived = true;
    this.set({ phase: 'confirming' });
    try { const receipt = await this.port.confirm(request); this.acceptReceipt(receipt); this.set({ receipt, phase: 'completed', message: 'Simulated completion. Nothing was charged or recorded.' }); }
    catch {
      this.recoveryInFlight = true;
      this.set({ phase: 'payment_unknown', recoveryPending: true, message: 'Payment outcome unknown. Keep the original checkout reference; do not take another payment or create another purchase.' });
      try { const quote = await this.port.markUnknown(this.request('unknown')); this.acceptQuote(quote, 'reconciliation_required'); this.set({ quote }); } catch { /* Preserve reference and unknown status even when the acknowledgement fails. */ }
      finally { this.recoveryInFlight = false; this.set({ recoveryPending: false }); }
    }
  }
  private acceptReceipt(receipt: Receipt) {
    decodeReceiptEnvelope({ receipt });
    const quote = this.state.quote;
    if (!quote || receipt.checkoutId !== quote.checkoutId || receipt.offerVersionId !== quote.offerVersionId || receipt.paymentBasis !== 'staff_attestation' || receipt.purchaseTotalPence !== quote.purchaseTotalPence || receipt.eligibleSubtotalPence !== quote.eligibleSubtotalPence || receipt.excludedSubtotalPence !== quote.excludedSubtotalPence || receipt.branchId !== this.branchId || receipt.creditConsumedPence !== quote.creditRequiredPence || receipt.savingPence !== quote.savingPence || receipt.payablePence !== quote.payablePence) throw new CreditClientError('refused', 'receipt_mismatch');
  }
  async checkStatus() {
    if (this.state.phase !== 'payment_unknown' || !this.state.quote || this.recoveryInFlight) return;
    this.recoveryInFlight = true;
    this.set({ recoveryPending: true, message: 'Checking the original checkout; do not take another payment.' });
    try {
      const status = await this.port.status({ checkoutId: this.state.quote.checkoutId });
      this.acceptQuote(status.quote, status.state);
      decodeStatusEnvelope({ quote: status.quote, receipt: status.receipt, correction: status.correction });
      if (status.state === 'voided' && status.receipt && status.correction) { this.acceptReceipt(status.receipt); this.set({ quote: status.quote, receipt: status.receipt, correction: status.correction, phase: 'corrected', message: 'Recovered the original simulated receipt and separate correction.' }); }
      else if (status.state === 'completed' && status.receipt) { this.acceptReceipt(status.receipt); this.set({ quote: status.quote, receipt: status.receipt, phase: 'completed', message: 'Recovered the same simulated receipt.' }); }
      else if (status.state === 'reserved' || status.state === 'reconciliation_required') this.set({ quote: status.quote, message: 'Reservation is still held. Authorized reconciliation is needed; do not start a new purchase.' });
      else if (status.state === 'preview' && !this.paymentMayHaveBeenReceived) this.set({ quote: status.quote, phase: 'preview', message: 'No reservation committed. Retry the same reservation before payment.' });
      else this.set({ message: 'Status requires authorized reconciliation.' });
    } catch { this.set({ message: 'Status unavailable. Keep the same checkout reference; do not retry as a new purchase.' }); }
    finally { this.recoveryInFlight = false; this.set({ recoveryPending: false }); }
  }
  async cancel() {
    if (!['preview', 'reserved'].includes(this.state.phase)) return;
    this.set({ phase: 'cancelling' });
    try { await this.port.cancel(this.request('cancel')); this.set({ phase: 'cancelled', message: 'Simulated cancellation acknowledged.' }); }
    catch { this.set({ phase: 'payment_unknown', message: 'Cancellation outcome unknown. Keep this reference and check status.' }); }
  }
  async void(reasonCode: string) {
    if (this.state.phase !== 'completed' || !this.state.receipt || !reasonCode) return;
    if (this.reason && this.reason !== reasonCode) { this.set({ message: 'Retry the same correction reason.' }); return; }
    this.reason = reasonCode;
    const request = this.request('void', [reasonCode]); this.set({ phase: 'correcting' });
    try {
      const correction = await this.port.void({ ...request, reasonCode });
      decodeCorrectionEnvelope({ correction });
      if (correction.originalReceiptId !== this.state.receipt!.receiptId || correction.checkoutId !== request.checkoutId || correction.restoredCreditPence !== this.state.receipt!.creditConsumedPence || correction.reversedSavingPence !== this.state.receipt!.savingPence) throw new CreditClientError('refused', 'correction_mismatch');
      this.set({ correction, phase: 'corrected', message: 'Simulated correction; original receipt retained.' });
    } catch { this.set({ phase: 'completed', message: 'Correction unconfirmed. Retry the same reason and key.' }); }
  }
}
