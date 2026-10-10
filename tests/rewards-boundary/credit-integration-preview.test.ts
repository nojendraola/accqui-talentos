import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreditIntegrationPreview, CreditIntegrationOutcome } from '@/components/rewards/credit-integration/CreditIntegrationPreview';
import { CreditCheckoutController } from '@/lib/rewards/credit-integration/controller';
import { CreditClientError, disabledCheckoutAdapter, unavailableOfferAdapter, type CheckoutPort, type PriceRequest, type CheckoutRequest, type Quote, type Status } from '@/lib/rewards/credit-integration/contracts';
import { createMockCheckoutPort, MOCK_BRANCH, MOCK_SESSION_CODE, MOCK_DECLARATION_ID } from '@/lib/rewards/credit-integration/mock-transport';
import { previewHttpIntent, checkoutHttpIntent, unsupportedReadOrCancelIntent } from '@/lib/rewards/credit-integration/http-intent';
const purchase = { purchaseTotalPence: 2000, eligibleSubtotalPence: 2000, excludedSubtotalPence: 0 };
const mock = (scenario: 'ordinary' | 'lost_confirmation' = 'ordinary') => createMockCheckoutPort({ NODE_ENV: 'test', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' }, scenario);
const controller = (port: CheckoutPort = mock()) => new CreditCheckoutController(port, MOCK_BRANCH, () => 'test');
async function reserved(c: CreditCheckoutController) { await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID); await c.reserve(); }
function outcome(c: CreditCheckoutController) {
  return renderToStaticMarkup(createElement(CreditIntegrationOutcome, {
    state: c.snapshot(), onReserve: () => {}, onConfirm: () => {}, onRecover: () => {}, onVoid: () => {},
  }));
}

describe('injected credit checkout controller', () => {
  it('renders an explicit integration simulation rather than a live financial tool', () => {
    const html = renderToStaticMarkup(createElement(CreditIntegrationPreview));
    expect(html).toContain('Integration simulation');
    expect(html).toContain('no live API');
    expect(html).toContain('Offer draft persistence, approval and publication endpoints are not implemented');
    expect(html).not.toContain('Payment received — simulate confirmation');
  });
  it('keeps real financial operations disabled regardless of browser configuration', async () => {
    for (const config of [{ featureEnabled: false, serverGatewayConfigured: false }, { featureEnabled: true, serverGatewayConfigured: true }]) {
      const port = disabledCheckoutAdapter(config);
      await expect(port.preview({ ...purchase, sessionCode: MOCK_SESSION_CODE, purchaseDeclarationId: MOCK_DECLARATION_ID, idempotencyKey: 'x', fingerprint: 'x' })).rejects.toBeInstanceOf(CreditClientError);
      const c = controller(port); await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID);
      expect(c.snapshot().quote).toBeNull(); expect(c.snapshot().phase).toBe('entry');
    }
  });
  it('refuses mock transport in production or without an exact flag', () => {
    expect(() => createMockCheckoutPort({ NODE_ENV: 'production', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toThrow();
    expect(() => createMockCheckoutPort({ NODE_ENV: 'test' })).toThrow();
  });
  it('does not implement offer persistence, approval or publication', async () => {
    const offers = unavailableOfferAdapter();
    await expect(offers.submitDraft()).rejects.toThrow('offer_persistence_not_implemented');
    await expect(offers.requestApproval()).rejects.toThrow('offer_approval_not_implemented');
    await expect(offers.publish()).rejects.toThrow('offer_publication_not_implemented');
  });
  it('completes an ordinary purchase without an extra customer consent operation', async () => {
    const c = controller(); await reserved(c); expect(c.snapshot().phase).toBe('reserved');
    await c.confirm(); expect(c.snapshot().receipt).toMatchObject({ savingPence: 200, payablePence: 1800 });
    const receipt = c.snapshot().receipt; await c.confirm(); expect(c.snapshot().receipt).toBe(receipt);
  });
  it('shows proposed savings before staff payment and confirms them only after the original receipt', async () => {
    const c = controller(); await reserved(c);
    const before = outcome(c);
    expect(before).toContain('Proposed discount, not yet earned');
    expect(before).toContain('Show this price before the business takes payment');
    expect(before).toContain('Ordinary discounts need no second customer tap');
    expect(before).toContain('Payment received — simulate staff confirmation');
    expect(before).not.toContain('fictional saving confirmed');
    await c.confirm();
    const after = outcome(c);
    expect(after).toContain('Original receipt:');
    expect(after).toContain('fictional saving confirmed');
    expect(after).not.toContain('Payment received — simulate staff confirmation');
  });
  it('shows an in-flight original confirmation without offering a second payment action', async () => {
    const port = mock(); let calls = 0;
    let finish!: () => void;
    const reply = new Promise<void>(resolve => { finish = resolve; });
    const c = controller({ ...port, confirm: async request => { calls++; return reply.then(() => port.confirm(request)); } });
    await reserved(c);
    const first = c.confirm(); await c.confirm();
    expect(calls).toBe(1);
    expect(c.snapshot().phase).toBe('confirming');
    expect(outcome(c)).toContain('Confirming this original checkout. Do not take another payment.');
    expect(outcome(c)).not.toContain('Payment received — simulate staff confirmation');
    expect(outcome(c)).not.toContain('fictional saving confirmed');
    finish();
    await first;
    expect(c.snapshot().phase).toBe('completed');
  });
  it('invalidates a preview after basket changes and forbids editing a held purchase', async () => {
    const c = controller(); await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID); expect(c.editPurchase()).toBe(true); expect(c.snapshot().quote).toBeNull();
    await reserved(c); expect(c.editPurchase()).toBe(false); expect(c.snapshot().phase).toBe('reserved');
  });
  it('retries an uncertain preview with exactly the same key and fingerprint', async () => {
    const port = mock(); const requests: PriceRequest[] = []; let fail = true;
    const c = controller({ ...port, preview: async request => { requests.push(request); if (fail) { fail = false; throw new CreditClientError('uncertain', 'network'); } return port.preview(request); } });
    await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID); expect(c.snapshot().phase).toBe('preview_unknown');
    await c.preview({ ...purchase, purchaseTotalPence: 3000, eligibleSubtotalPence: 3000 }, MOCK_SESSION_CODE, MOCK_DECLARATION_ID);
    expect(c.snapshot().phase).toBe('preview_unknown'); expect(requests).toHaveLength(1);
    await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID); expect(requests[1]).toEqual(requests[0]);
  });
  it('keeps the reference and recovers the same receipt after lost confirmation', async () => {
    const c = controller(mock('lost_confirmation')); await reserved(c); const reference = c.snapshot().quote!.checkoutId;
    await c.confirm(); expect(c.snapshot().phase).toBe('payment_unknown'); expect(c.snapshot().quote!.checkoutId).toBe(reference); expect(c.editPurchase()).toBe(false);
    const unknown = outcome(c);
    expect(unknown).toContain(`Original checkout reference: <strong>${reference}</strong>`);
    expect(unknown).toContain('Do not take another payment, start a new purchase, or claim a saving.');
    expect(unknown).toContain('Recover original checkout status');
    expect(unknown).not.toContain('fictional saving confirmed');
    expect(unknown).not.toContain('Payment received — simulate staff confirmation');
    await c.checkStatus(); expect(c.snapshot().phase).toBe('completed'); expect(c.snapshot().receipt!.checkoutId).toBe(reference);
    expect(outcome(c)).toContain('fictional saving confirmed');
  });
  it('recovers an externally corrected checkout with its original receipt intact', async () => {
    const port = mock('lost_confirmation'); const c = controller(port); await reserved(c); await c.confirm();
    const checkout = c.snapshot().quote!;
    const original = (await port.status({ checkoutId: checkout.checkoutId })).receipt;
    await port.void({ checkoutId: checkout.checkoutId, expectedPriceRevision: checkout.priceRevision, idempotencyKey: 'external-manager-correction', fingerprint: 'external', reasonCode: 'staff_entry_error' });
    await c.checkStatus(); expect(c.snapshot().phase).toBe('corrected');
    expect(c.snapshot().receipt).toEqual(original);
    expect(c.snapshot().correction!.originalReceiptId).toBe(original!.receiptId);
    expect(outcome(c)).toContain('saving reversed by separate correction');
    expect(outcome(c)).not.toContain('fictional saving confirmed');
  });
  it('keeps a still-unknown payment held rather than initiating another purchase', async () => {
    const port = mock(); const c = controller({ ...port, confirm: async () => { throw new CreditClientError('uncertain', 'network'); } });
    await reserved(c); await c.confirm(); await c.checkStatus();
    expect(c.snapshot().phase).toBe('payment_unknown'); expect(c.snapshot().quote!.state).toBe('reconciliation_required');
    await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID); expect(c.snapshot().phase).toBe('payment_unknown');
  });
  it('refuses cross-branch or welcome-consent quotes', async () => {
    for (const mutate of [(q: Awaited<ReturnType<CheckoutPort['preview']>>) => ({ ...q, branchId: 'other' }), (q: Awaited<ReturnType<CheckoutPort['preview']>>) => ({ ...q, requiresCustomerConsent: true as unknown as false })]) {
      const port = mock(); const c = controller({ ...port, preview: async request => mutate(await port.preview(request)) });
      await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID); expect(c.snapshot().quote).toBeNull();
    }
  });
  it('rejects changed server price during reservation and preserves reference for reconciliation', async () => {
    const port = mock(); const c = controller({ ...port, reserve: async request => ({ ...await port.reserve(request), savingPence: 100, creditRequiredPence: 100, payablePence: 1900 }) });
    await reserved(c); expect(c.snapshot().phase).toBe('payment_unknown'); expect(c.snapshot().quote!.savingPence).toBe(200);
  });
  it('refuses a non-preview result and retries only the same uncertain preview intent', async () => {
    const port = mock(); const requests: PriceRequest[] = [];
    const c = controller({ ...port, preview: async request => { requests.push(request); return { ...await port.preview(request), state: 'reserved' }; } });
    await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID);
    expect(c.snapshot().phase).toBe('preview_unknown'); expect(c.snapshot().quote).toBeNull();
    expect(c.editPurchase()).toBe(false);
    await c.preview(purchase, MOCK_SESSION_CODE, MOCK_DECLARATION_ID);
    expect(requests[1]).toEqual(requests[0]);
  });
  it('does not enable confirmation for a reserve response in any other state', async () => {
    for (const state of ['preview', 'completed', 'reconciliation_required', 'voided'] as const) {
      const port = mock(); let confirms = 0;
      const c = controller({ ...port, reserve: async request => ({ ...await port.reserve(request), state }), confirm: async request => { confirms++; return port.confirm(request); } });
      await reserved(c); await c.confirm();
      expect(c.snapshot().phase).toBe('payment_unknown'); expect(confirms).toBe(0);
      expect(c.snapshot().quote!.state).toBe('preview');
    }
  });
  it('never reopens reservation when a stale preview arrives after payment uncertainty', async () => {
    const port = mock(); let stale: Quote; let reserves = 0;
    const c = controller({ ...port,
      preview: async request => { stale = await port.preview(request); return stale; },
      reserve: async request => { reserves++; return port.reserve(request); },
      confirm: async () => { throw new CreditClientError('uncertain', 'network'); },
      status: async () => ({ state: 'preview', quote: stale, receipt: null, correction: null }),
    });
    await reserved(c); await c.confirm(); await c.checkStatus(); await c.reserve();
    expect(c.snapshot().phase).toBe('payment_unknown'); expect(c.snapshot().quote!.state).toBe('reconciliation_required');
    expect(c.editPurchase()).toBe(false); expect(reserves).toBe(1);
  });
  it('retries an uncommitted reservation with the original key only before payment', async () => {
    const port = mock(); const requests: CheckoutRequest[] = [];
    const c = controller({ ...port, reserve: async request => { requests.push(request); if (requests.length === 1) throw new CreditClientError('uncertain', 'network'); return port.reserve(request); } });
    await reserved(c); await c.checkStatus(); expect(c.snapshot().phase).toBe('preview');
    await c.reserve(); expect(c.snapshot().phase).toBe('reserved'); expect(requests[1]).toEqual(requests[0]);
  });
  it('rejects contradictory recovery states without accepting an otherwise matching receipt', async () => {
    const port = mock('lost_confirmation');
    const c = controller({ ...port, status: async request => { const response = await port.status(request); return { ...response, quote: { ...response.quote, state: 'reserved' } }; } });
    await reserved(c); await c.confirm(); await c.checkStatus();
    expect(c.snapshot().phase).toBe('payment_unknown'); expect(c.snapshot().receipt).toBeNull();
  });
  it('allows only one recovery read in flight so late replies cannot overwrite completion', async () => {
    const port = mock('lost_confirmation'); let reads = 0; let finish!: (result: Status) => void;
    const reply = new Promise<Status>(resolve => { finish = resolve; });
    const c = controller({ ...port, status: async () => { reads++; return reply; } });
    await reserved(c); await c.confirm();
    const first = c.checkStatus(); await c.checkStatus(); expect(reads).toBe(1);
    expect(c.snapshot().recoveryPending).toBe(true);
    expect(outcome(c)).toContain('disabled=""');
    expect(outcome(c)).toContain('Checking original checkout…');
    finish(await port.status({ checkoutId: c.snapshot().quote!.checkoutId })); await first;
    expect(c.snapshot().phase).toBe('completed');
    expect(c.snapshot().recoveryPending).toBe(false);
  });
  it('does not accept malformed receipt or correction identities from an injected port', async () => {
    const port = mock(); const c = controller({ ...port, confirm: async request => ({ ...await port.confirm(request), receiptId: '' }) });
    await reserved(c); await c.confirm(); expect(c.snapshot().phase).toBe('payment_unknown'); expect(c.snapshot().receipt).toBeNull();
    const secondPort = mock(); const second = controller({ ...secondPort, void: async request => ({ ...await secondPort.void(request), correctedAt: 'not-a-time' }) });
    await reserved(second); await second.confirm(); const original = second.snapshot().receipt;
    await second.void('staff_entry_error'); expect(second.snapshot().phase).toBe('completed');
    expect(second.snapshot().correction).toBeNull(); expect(second.snapshot().receipt).toBe(original);
  });
  it('preserves original receipt and stable correction intent through uncertainty', async () => {
    const port = mock(); const requests: (CheckoutRequest & { reasonCode: string })[] = []; let fail = true;
    const c = controller({ ...port, void: async request => { requests.push(request); if (fail) { fail = false; throw new CreditClientError('uncertain', 'network'); } return port.void(request); } });
    await reserved(c); await c.confirm(); const receipt = c.snapshot().receipt;
    await c.void('staff_entry_error'); await c.void('different_reason'); expect(requests).toHaveLength(1);
    await c.void('staff_entry_error'); expect(requests[1]).toEqual(requests[0]); expect(c.snapshot().phase).toBe('corrected'); expect(c.snapshot().receipt).toBe(receipt);
  });
  it('maps only allowed body fields and never forwards caller scope or fingerprints', () => {
    const request = { ...purchase, sessionCode: MOCK_SESSION_CODE, purchaseDeclarationId: MOCK_DECLARATION_ID, idempotencyKey: 'stable-key', fingerprint: 'local-only', branchId: 'forged', memberId: 'forged', actor: 'forged' };
    const intent = previewHttpIntent(request);
    expect(intent.path).toBe('/v1/credit/checkouts/preview');
    expect(intent.headers).toEqual({ 'Idempotency-Key': 'stable-key', 'Content-Type': 'application/json' });
    expect(Object.keys(intent.body).sort()).toEqual(['sessionCode', 'purchaseDeclarationId', 'purchaseTotalPence', 'eligibleSubtotalPence', 'excludedSubtotalPence'].sort());
    const operation = { checkoutId: 'checkout-1', expectedPriceRevision: 'a'.repeat(64), idempotencyKey: 'same', fingerprint: 'local-only' };
    expect(checkoutHttpIntent('confirm', operation)).toMatchObject({ path: '/v1/credit/checkouts/checkout-1/confirm-payment', body: { priceRevision: 'a'.repeat(64) } });
    expect(checkoutHttpIntent('void', { ...operation, reasonCode: 'staff_entry_error' }).body).toEqual({ reasonCode: 'staff_entry_error' });
    expect(() => unsupportedReadOrCancelIntent()).toThrow('status_cancel_reconciliation_ports_not_implemented');
  });
  it('never calls live transport or changes shared authorization/navigation', () => {
    const page = readFileSync('src/app/partners/portal/credit-integration-preview/page.tsx', 'utf8');
    expect(page).toContain("process.env.NODE_ENV === 'production'"); expect(page).toContain("process.env.ACCQUI_CREDIT_MODEL_PREVIEW !== 'true'");
    for (const file of ['contracts.ts', 'controller.ts', 'mock-transport.ts']) expect(readFileSync(`src/lib/rewards/credit-integration/${file}`, 'utf8')).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|['"]use server['"]/);
  });
});
