/** Explicit local mock; never imported by a live gateway or production route. */
import { CreditClientError, type CheckoutPort, type CheckoutRequest, type Correction, type PriceRequest, type Quote, type Receipt, type Status } from './contracts';
export const MOCK_BRANCH = 'fictional-branch';
export const MOCK_SESSION_CODE = 'DEMO-4827';
export const MOCK_DECLARATION_ID = 'DEMO-DECLARATION-1';
export function createMockCheckoutPort(environment: { NODE_ENV?: string; ACCQUI_CREDIT_MODEL_PREVIEW?: string }, scenario: 'ordinary' | 'lost_confirmation' = 'ordinary'): CheckoutPort {
  if (environment.NODE_ENV === 'production' || environment.ACCQUI_CREDIT_MODEL_PREVIEW !== 'true') throw new CreditClientError('unavailable', 'mock_transport_disabled');
  let quote: Quote | null = null; let receipt: Receipt | null = null; let correction: Correction | null = null;
  let status: Status['state'] = 'preview'; let lost = false;
  const results = new Map<string, { fingerprint: string; result: unknown }>();
  function checkout(request: CheckoutRequest) { if (!quote || request.checkoutId !== quote.checkoutId || request.expectedPriceRevision !== quote.priceRevision) throw new CreditClientError('refused', 'checkout_or_revision_mismatch'); }
  function replay<T>(operation: string, request: { idempotencyKey: string; fingerprint: string }, work: () => T): T {
    const key = `${operation}:${request.idempotencyKey}`;
    const previous = results.get(key);
    if (previous) { if (previous.fingerprint !== request.fingerprint) throw new CreditClientError('refused', 'idempotency_conflict'); return previous.result as T; }
    const result = work(); results.set(key, { fingerprint: request.fingerprint, result }); return result;
  }
  return {
    mode: 'simulation',
    async preview(request: PriceRequest) {
      if (request.sessionCode !== MOCK_SESSION_CODE || request.purchaseDeclarationId !== MOCK_DECLARATION_ID) throw new CreditClientError('auth_denied', 'fictional_customer_session_required');
      return replay('preview', request, () => {
        // Single fictional 10% scenario, not an authoritative pricing engine.
        if (request.eligibleSubtotalPence <= 0 || request.eligibleSubtotalPence > 50000) throw new CreditClientError('refused', 'outside_fixture_amounts');
        const savingPence = Math.floor(request.eligibleSubtotalPence / 10);
        quote = { purchaseTotalPence: request.purchaseTotalPence, eligibleSubtotalPence: request.eligibleSubtotalPence, excludedSubtotalPence: request.excludedSubtotalPence, branchId: MOCK_BRANCH, checkoutId: 'SIM-CHECKOUT-1', offerVersionId: 'SIM-OFFER-1', priceRevision: 'a'.repeat(64),
          savingPence, creditRequiredPence: savingPence, payablePence: request.purchaseTotalPence - savingPence,
          expiresAt: '2026-10-10T12:01:00.000Z', requiresCustomerConsent: false, state: 'preview' };
        status = 'preview'; return quote;
      });
    },
    async reserve(request) { checkout(request); return replay('reserve', request, () => { status = 'reserved'; quote = { ...quote!, state: 'reserved' }; return quote; }); },
    async confirm(request) {
      checkout(request);
      const result = replay('confirm', request, () => {
        if (status !== 'reserved' && status !== 'reconciliation_required') throw new CreditClientError('refused', 'not_reserved');
        const price = quote!;
        receipt = { purchaseTotalPence: price.purchaseTotalPence, eligibleSubtotalPence: price.eligibleSubtotalPence, excludedSubtotalPence: price.excludedSubtotalPence,
          checkoutId: price.checkoutId, branchId: price.branchId, offerVersionId: price.offerVersionId, savingPence: price.savingPence, payablePence: price.payablePence,
          receiptId: 'SIM-RECEIPT-1', creditConsumedPence: price.creditRequiredPence, completedAt: '2026-10-10T12:00:00.000Z', paymentBasis: 'staff_attestation' };
        status = 'completed'; quote = { ...price, state: status }; return receipt;
      });
      if (scenario === 'lost_confirmation' && !lost) { lost = true; throw new CreditClientError('uncertain', 'simulated_lost_acknowledgement'); }
      return result;
    },
    async markUnknown(request) { checkout(request); return replay('unknown', request, () => { if (status === 'completed') throw new CreditClientError('refused', 'already_completed'); status = 'reconciliation_required'; quote = { ...quote!, state: 'reconciliation_required' }; return quote; }); },
    async status(request) { if (!quote || request.checkoutId !== quote.checkoutId) throw new CreditClientError('refused', 'checkout_missing'); return { state: status, quote, receipt, correction }; },
    async cancel(request) { checkout(request); return replay('cancel', request, () => { if (status === 'completed' || status === 'reconciliation_required') throw new CreditClientError('refused', 'requires_reconciliation'); throw new CreditClientError('unavailable', 'cancel_port_not_implemented'); }); },
    async void(request) { checkout(request); return replay('void', request, () => {
      if (!receipt || status !== 'completed') throw new CreditClientError('refused', 'not_completed');
      correction = { correctionId: 'SIM-CORRECTION-1', originalReceiptId: receipt.receiptId, checkoutId: receipt.checkoutId,
        restoredCreditPence: receipt.creditConsumedPence, reversedSavingPence: receipt.savingPence, correctedAt: '2026-10-10T12:02:00.000Z' };
      status = 'voided'; quote = { ...quote!, state: status }; return correction;
    }); },
  };
}
