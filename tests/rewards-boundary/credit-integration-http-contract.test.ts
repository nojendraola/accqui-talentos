import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeCheckoutFailure, decodeQuoteEnvelope, decodeReceiptEnvelope, decodeCorrectionEnvelope, decodeStatusEnvelope } from '@/lib/rewards/credit-integration/http-response';
import { createDraftFixtureAdapter } from '@/lib/rewards/credit-integration/draft-adapter';
import { previewHttpIntent, checkoutHttpIntent } from '@/lib/rewards/credit-integration/http-intent';
const purchase = { purchaseTotalPence: 2000, eligibleSubtotalPence: 2000, excludedSubtotalPence: 0 };
const quote = { ...purchase, checkoutId: 'checkout-1', branchId: 'branch-1', offerVersionId: 'offer-1', priceRevision: 'a'.repeat(64), savingPence: 200, creditRequiredPence: 200, payablePence: 1800, expiresAt: '2026-10-10T12:01:00.000Z', requiresCustomerConsent: false, state: 'reserved' };
const receipt = { ...purchase, receiptId: 'receipt-1', checkoutId: 'checkout-1', branchId: 'branch-1', offerVersionId: 'offer-1', savingPence: 200, creditConsumedPence: 200, payablePence: 1800, completedAt: '2026-10-10T12:00:00.000Z', paymentBasis: 'staff_attestation' };
const correction = { correctionId: 'correction-1', originalReceiptId: 'receipt-1', checkoutId: 'checkout-1', restoredCreditPence: 200, reversedSavingPence: 200, correctedAt: '2026-10-10T12:02:00.000Z' };
const operation = { checkoutId: 'checkout-1', expectedPriceRevision: 'a'.repeat(64), idempotencyKey: 'operation-1', fingerprint: 'local-not-wire' };
describe('frozen ordinary checkout transport draft client', () => {
  it('decodes the additive partner status envelope with state only inside the quote', () => {
    for (const state of ['preview', 'reserved', 'reconciliation_required']) {
      const snapshot = { quote: { ...quote, state }, receipt: null, correction: null };
      expect(decodeStatusEnvelope(snapshot)).toEqual({ ...snapshot, state });
    }
    const completed = { quote: { ...quote, state: 'completed' }, receipt, correction: null };
    expect(decodeStatusEnvelope(completed)).toEqual({ ...completed, state: 'completed' });
    const voided = { quote: { ...quote, state: 'voided' }, receipt, correction };
    expect(decodeStatusEnvelope(voided)).toEqual({ ...voided, state: 'voided' });
  });
  it('refuses impossible status/receipt/correction combinations and extra wire state', () => {
    for (const snapshot of [
      { quote, receipt, correction: null },
      { quote: { ...quote, state: 'completed' }, receipt: null, correction: null },
      { quote: { ...quote, state: 'completed' }, receipt, correction },
      { quote: { ...quote, state: 'voided' }, receipt, correction: null },
      { quote, receipt: null, correction: null, state: 'reserved' },
      { quote, receipt: null },
    ]) expect(() => decodeStatusEnvelope(snapshot)).toThrow('invalid_checkout_response');
  });
  it('rejects mismatched original receipt and correction linkage, amount or chronology', () => {
    for (const changed of [{ ...receipt, branchId: 'other' }, { ...receipt, offerVersionId: 'other' }, { ...receipt, checkoutId: 'other' }, { ...receipt, savingPence: 100, creditConsumedPence: 100, payablePence: 1900 }]) expect(() => decodeStatusEnvelope({ quote: { ...quote, state: 'completed' }, receipt: changed, correction: null })).toThrow();
    for (const changed of [{ ...correction, originalReceiptId: 'other' }, { ...correction, checkoutId: 'other' }, { ...correction, restoredCreditPence: 100, reversedSavingPence: 100 }, { ...correction, correctedAt: '2026-10-10T11:00:00.000Z' }]) expect(() => decodeStatusEnvelope({ quote: { ...quote, state: 'voided' }, receipt, correction: changed })).toThrow();
  });
  it('decodes separate quote, immutable receipt and correction envelopes with canonical ISO times', () => {
    expect(decodeQuoteEnvelope({ quote })).toEqual(quote);
    expect(decodeReceiptEnvelope({ receipt })).toEqual(receipt);
    expect(decodeCorrectionEnvelope({ correction })).toEqual(correction);
    expect(() => decodeQuoteEnvelope({ id: quote.checkoutId, quote })).toThrow();
  });
  it('refuses private fields, aliases, numeric times and malformed/inconsistent price payloads', () => {
    for (const changed of [{ ...quote, sessionCode: 'private' }, { ...quote, id: quote.checkoutId }, { ...quote, expiresAt: 1 }, { ...quote, expiresAt: '2026-02-30T12:00:00.000Z' }, { ...quote, creditRequiredPence: 100 }, { ...quote, payablePence: 1801 }, { ...quote, priceRevision: 'revision' }, { ...quote, requiresCustomerConsent: true }]) expect(() => decodeQuoteEnvelope({ quote: changed })).toThrow();
    expect(() => decodeReceiptEnvelope({ receipt: { ...receipt, memberId: 'private' } })).toThrow();
    expect(() => decodeCorrectionEnvelope({ correction: { ...correction, reversedSavingPence: 100 } })).toThrow();
  });
  it('maps the frozen server errors without displaying raw diagnostics', () => {
    expect(decodeCheckoutFailure(403, { code: 'staff_not_assigned', message: 'Checkout request could not be completed.' }).kind).toBe('auth_denied');
    expect(decodeCheckoutFailure(501, { code: 'operation_not_implemented', message: 'Checkout request could not be completed.' }).kind).toBe('unavailable');
    expect(() => decodeCheckoutFailure(503, { code: 'checkout_unavailable', message: 'database password secret' })).toThrow('invalid_checkout_response');
  });
  it('uses exact endpoints and body names while leaving status/cancel unavailable', async () => {
    const requests: unknown[] = [];
    const adapter = createDraftFixtureAdapter({ NODE_ENV: 'test', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' }, { kind: 'local_fixture', execute: async intent => { requests.push(intent); return { status: 200, payload: intent.path.endsWith('/confirm-payment') ? { receipt } : intent.path.endsWith('/void') ? { correction } : { quote } }; } });
    await adapter.preview({ ...purchase, sessionCode: 'session-1', purchaseDeclarationId: 'declaration-1', idempotencyKey: 'preview-1', fingerprint: 'local' });
    await adapter.reserve(operation); await adapter.confirm(operation); await adapter.markUnknown(operation); await adapter.void({ ...operation, reasonCode: 'full_unfulfilled' });
    expect((requests as { path: string }[]).map(value => value.path)).toEqual(['/v1/credit/checkouts/preview', '/v1/credit/checkouts/checkout-1/reserve', '/v1/credit/checkouts/checkout-1/confirm-payment', '/v1/credit/checkouts/checkout-1/payment-unknown', '/v1/credit/checkouts/checkout-1/void']);
    await expect(adapter.status({ checkoutId: 'checkout-1' })).rejects.toThrow('operation_not_implemented');
    await expect(adapter.cancel(operation)).rejects.toThrow('operation_not_implemented');
  });
  it('does not run fixture adapters in production and sends no credential or asserted actor', () => {
    expect(() => createDraftFixtureAdapter({ NODE_ENV: 'production', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' }, { kind: 'local_fixture', execute: async () => ({ status: 200, payload: {} }) })).toThrow();
    const intent = previewHttpIntent({ ...purchase, sessionCode: 'session-1', purchaseDeclarationId: 'declaration-1', idempotencyKey: 'preview-1', fingerprint: 'local' });
    expect(intent.headers).toEqual({ 'Idempotency-Key': 'preview-1', 'Content-Type': 'application/json' });
    expect(JSON.stringify(intent)).not.toMatch(/fingerprint|Authorization|memberId|branchId|actorId/);
    expect(() => checkoutHttpIntent('reserve', { ...operation, idempotencyKey: 'key with spaces' })).toThrow();
    expect(() => checkoutHttpIntent('reserve', { ...operation, expectedPriceRevision: 'old-format' })).toThrow();
    for (const name of ['draft-adapter.ts', 'http-intent.ts', 'http-response.ts']) expect(readFileSync(`src/lib/rewards/credit-integration/${name}`, 'utf8')).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|['"]use server['"]/);
  });
});
