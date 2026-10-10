import { CreditClientError, type CheckoutRequest, type PriceRequest } from './contracts';
/** Draft wire mapping only. This object does not send a request or provide credentials.
 * A future same-origin server gateway must supply verified actor/branch context. */
export type HttpIntent = { method: 'POST'; path: string; headers: { 'Idempotency-Key': string; 'Content-Type': 'application/json' }; body: Record<string, string | number> };
export type ReadHttpIntent = { method: 'GET'; path: string; headers: Record<string, never> };
const mount = '/v1/credit/checkouts';
function headers(key: string) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(key)) throw new CreditClientError('refused', 'invalid_idempotency_key');
  return { 'Idempotency-Key': key, 'Content-Type': 'application/json' as const };
}
export function previewHttpIntent(request: PriceRequest): HttpIntent {
  return { method: 'POST', path: `${mount}/preview`, headers: headers(request.idempotencyKey), body: {
    sessionCode: request.sessionCode, purchaseDeclarationId: request.purchaseDeclarationId,
    purchaseTotalPence: request.purchaseTotalPence, eligibleSubtotalPence: request.eligibleSubtotalPence, excludedSubtotalPence: request.excludedSubtotalPence,
  } };
}
export function checkoutHttpIntent(operation: 'reserve' | 'confirm' | 'unknown' | 'void', request: CheckoutRequest & { reasonCode?: string }): HttpIntent {
  if (typeof request.checkoutId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(request.checkoutId)) throw new CreditClientError('refused', 'invalid_checkout_id');
  const suffix = { reserve: 'reserve', confirm: 'confirm-payment', unknown: 'payment-unknown', void: 'void' }[operation];
  if (!suffix) throw new CreditClientError('unavailable', 'operation_not_implemented');
  if (operation !== 'void' && !/^[a-f0-9]{64}$/.test(request.expectedPriceRevision)) throw new CreditClientError('refused', 'invalid_price_revision');
  if (operation === 'void' && (typeof request.reasonCode !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(request.reasonCode))) throw new CreditClientError('refused', 'reason_required');
  return { method: 'POST', path: `${mount}/${encodeURIComponent(request.checkoutId)}/${suffix}`, headers: headers(request.idempotencyKey),
    body: operation === 'void' ? { reasonCode: request.reasonCode! } : { priceRevision: request.expectedPriceRevision } };
}
export function unsupportedReadOrCancelIntent(): never {
  throw new CreditClientError('unavailable', 'status_cancel_reconciliation_ports_not_implemented');
}
/** Separate additive partner router; the ordinary mutation router alone still
 * refuses this route. There is no body, query or idempotency key on a read. */
export function statusHttpIntent(checkoutId: string): ReadHttpIntent {
  if (typeof checkoutId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(checkoutId)) throw new CreditClientError('refused', 'invalid_checkout_id');
  return { method: 'GET', path: `${mount}/${encodeURIComponent(checkoutId)}/status`, headers: {} };
}
