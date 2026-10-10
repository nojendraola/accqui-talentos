/** Decoder for ordinary-checkout-http-draft-v1-20261010. No request transport. */
import { CreditClientError, type Correction, type Purchase, type Quote, type Receipt, type Status } from './contracts';
function invalid(): never { throw new CreditClientError('uncertain', 'invalid_checkout_response'); }
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return invalid();
  const found = Object.keys(value); if (found.length !== keys.length || found.some(key => !keys.includes(key))) return invalid();
  return value as Record<string, unknown>;
}
function reference(value: unknown): string { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value)) return invalid(); return value; }
function pence(value: unknown): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid(); return value; }
function iso(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return invalid();
  const date = new Date(value); if (!Number.isFinite(date.getTime()) || date.getTime() < 0 || date.toISOString() !== value) return invalid(); return value;
}
const purchaseKeys = ['purchaseTotalPence', 'eligibleSubtotalPence', 'excludedSubtotalPence'];
function purchase(value: Record<string, unknown>): Purchase {
  const result = { purchaseTotalPence: pence(value.purchaseTotalPence), eligibleSubtotalPence: pence(value.eligibleSubtotalPence), excludedSubtotalPence: pence(value.excludedSubtotalPence) };
  if (BigInt(result.eligibleSubtotalPence) + BigInt(result.excludedSubtotalPence) !== BigInt(result.purchaseTotalPence)) return invalid(); return result;
}
function price(value: Record<string, unknown>, amounts: Purchase, creditField: string) {
  const savingPence = pence(value.savingPence), credit = pence(value[creditField]), payablePence = pence(value.payablePence);
  if (credit !== savingPence || savingPence > amounts.eligibleSubtotalPence || payablePence !== amounts.purchaseTotalPence - savingPence) return invalid();
  return { savingPence, credit, payablePence };
}
export function decodeQuoteEnvelope(payload: unknown): Quote {
  const outer = record(payload, ['quote']);
  const value = record(outer.quote, [...purchaseKeys, 'checkoutId', 'branchId', 'offerVersionId', 'priceRevision', 'savingPence', 'creditRequiredPence', 'payablePence', 'expiresAt', 'requiresCustomerConsent', 'state']);
  if (typeof value.priceRevision !== 'string' || !/^[a-f0-9]{64}$/.test(value.priceRevision) || value.requiresCustomerConsent !== false || !['preview', 'reserved', 'reconciliation_required', 'completed', 'voided'].includes(value.state as string)) return invalid();
  const amounts = purchase(value), money = price(value, amounts, 'creditRequiredPence');
  return { ...amounts, checkoutId: reference(value.checkoutId), branchId: reference(value.branchId), offerVersionId: reference(value.offerVersionId), priceRevision: value.priceRevision,
    savingPence: money.savingPence, creditRequiredPence: money.credit, payablePence: money.payablePence, expiresAt: iso(value.expiresAt), requiresCustomerConsent: false, state: value.state as Quote['state'] };
}
export function decodeReceiptEnvelope(payload: unknown): Receipt {
  const outer = record(payload, ['receipt']);
  const value = record(outer.receipt, [...purchaseKeys, 'receiptId', 'checkoutId', 'branchId', 'offerVersionId', 'savingPence', 'creditConsumedPence', 'payablePence', 'completedAt', 'paymentBasis']);
  if (value.paymentBasis !== 'staff_attestation') return invalid();
  const amounts = purchase(value), money = price(value, amounts, 'creditConsumedPence');
  return { ...amounts, receiptId: reference(value.receiptId), checkoutId: reference(value.checkoutId), branchId: reference(value.branchId), offerVersionId: reference(value.offerVersionId),
    savingPence: money.savingPence, creditConsumedPence: money.credit, payablePence: money.payablePence, completedAt: iso(value.completedAt), paymentBasis: 'staff_attestation' };
}
export function decodeCorrectionEnvelope(payload: unknown): Correction {
  const outer = record(payload, ['correction']);
  const value = record(outer.correction, ['correctionId', 'originalReceiptId', 'checkoutId', 'restoredCreditPence', 'reversedSavingPence', 'correctedAt']);
  const restoredCreditPence = pence(value.restoredCreditPence), reversedSavingPence = pence(value.reversedSavingPence);
  if (restoredCreditPence !== reversedSavingPence) return invalid();
  return { correctionId: reference(value.correctionId), originalReceiptId: reference(value.originalReceiptId), checkoutId: reference(value.checkoutId), restoredCreditPence, reversedSavingPence, correctedAt: iso(value.correctedAt) };
}
export function decodeCheckoutFailure(status: number, payload: unknown): CreditClientError {
  const value = record(payload, ['code', 'message']);
  if (typeof value.code !== 'string' || !/^[a-z][a-z_]{0,99}$/.test(value.code) || value.message !== 'Checkout request could not be completed.') return invalid();
  return new CreditClientError(status === 401 || status === 403 ? 'auth_denied' : status === 400 || status === 404 || status === 409 ? 'refused' : status === 501 || status === 503 ? 'unavailable' : 'uncertain', value.code);
}
/** Additive partner status draft: state exists only inside the quote on wire.
 * No expiry inference, financial transition or customer/member authorization. */
export function decodeStatusEnvelope(payload: unknown): Status {
  const outer = record(payload, ['quote', 'receipt', 'correction']);
  const quote = decodeQuoteEnvelope({ quote: outer.quote });
  const receipt = outer.receipt === null ? null : decodeReceiptEnvelope({ receipt: outer.receipt });
  const correction = outer.correction === null ? null : decodeCorrectionEnvelope({ correction: outer.correction });
  const completed = quote.state === 'completed' || quote.state === 'voided';
  if (completed !== Boolean(receipt) || (quote.state === 'voided') !== Boolean(correction)) return invalid();
  if (receipt) {
    for (const key of ['checkoutId', 'branchId', 'offerVersionId', 'purchaseTotalPence', 'eligibleSubtotalPence', 'excludedSubtotalPence', 'savingPence', 'payablePence'] as const) if (receipt[key] !== quote[key]) return invalid();
    if (receipt.creditConsumedPence !== quote.creditRequiredPence) return invalid();
    if (correction && (correction.checkoutId !== quote.checkoutId || correction.originalReceiptId !== receipt.receiptId
      || correction.restoredCreditPence !== receipt.creditConsumedPence || correction.reversedSavingPence !== receipt.savingPence
      || Date.parse(correction.correctedAt) < Date.parse(receipt.completedAt))) return invalid();
  }
  return { state: quote.state, quote, receipt, correction };
}
