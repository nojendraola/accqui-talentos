/** Client orchestration draft. Authority and persisted prices belong to the server. */
export type Purchase = { eligibleSubtotalPence: number; excludedSubtotalPence: number; purchaseTotalPence: number };
export type Quote = Purchase & { checkoutId: string; branchId: string; offerVersionId: string; priceRevision: string; savingPence: number; creditRequiredPence: number; payablePence: number; expiresAt: string; requiresCustomerConsent: false; state: 'preview' | 'reserved' | 'reconciliation_required' | 'completed' | 'voided' };
export type Receipt = Purchase & { receiptId: string; checkoutId: string; branchId: string; offerVersionId: string; savingPence: number; creditConsumedPence: number; payablePence: number; completedAt: string; paymentBasis: 'staff_attestation' };
export type Correction = { correctionId: string; originalReceiptId: string; checkoutId: string; restoredCreditPence: number; reversedSavingPence: number; correctedAt: string };
export type Operation = { idempotencyKey: string; fingerprint: string };
export type PriceRequest = Purchase & Operation & { sessionCode: string; purchaseDeclarationId: string };
export type CheckoutRequest = Operation & { checkoutId: string; expectedPriceRevision: string };
export type Status = { state: 'preview' | 'reserved' | 'reconciliation_required' | 'completed' | 'voided'; quote: Quote; receipt: Receipt | null; correction: Correction | null };
export interface CheckoutPort {
  readonly mode: 'simulation' | 'disabled';
  preview(request: PriceRequest): Promise<Quote>;
  reserve(request: CheckoutRequest): Promise<Quote>;
  confirm(request: CheckoutRequest): Promise<Receipt>;
  markUnknown(request: CheckoutRequest): Promise<Quote>;
  status(request: { checkoutId: string }): Promise<Status>;
  cancel(request: CheckoutRequest): Promise<Quote>;
  void(request: CheckoutRequest & { reasonCode: string }): Promise<Correction>;
}
export class CreditClientError extends Error {
  constructor(readonly kind: 'refused' | 'uncertain' | 'unavailable' | 'auth_denied', readonly code: string) { super(code); }
}
/** No persistence or approval API exists yet. These failures are deliberately explicit. */
export function unavailableOfferAdapter() {
  return { submitDraft: async (): Promise<never> => { throw new CreditClientError('unavailable', 'offer_persistence_not_implemented'); },
    requestApproval: async (): Promise<never> => { throw new CreditClientError('unavailable', 'offer_approval_not_implemented'); },
    publish: async (): Promise<never> => { throw new CreditClientError('unavailable', 'offer_publication_not_implemented'); } };
}
export function disabledCheckoutAdapter(configuration: { featureEnabled: boolean; serverGatewayConfigured: boolean }): CheckoutPort {
  const fail = async (): Promise<never> => { throw new CreditClientError('unavailable', configuration.featureEnabled && configuration.serverGatewayConfigured ? 'live_credit_transport_not_implemented' : 'credit_feature_not_configured'); };
  return { mode: 'disabled', preview: fail, reserve: fail, confirm: fail, markUnknown: fail, status: fail, cancel: fail, void: fail };
}
