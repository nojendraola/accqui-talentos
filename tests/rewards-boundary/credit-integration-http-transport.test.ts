import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createCreditHttpTransport, type CreditHttpConfiguration } from '@/lib/rewards/credit-integration/http-transport';
const purchase = { purchaseTotalPence: 2000, eligibleSubtotalPence: 2000, excludedSubtotalPence: 0 };
const quote = { ...purchase, checkoutId: 'checkout-1', branchId: 'branch-1', offerVersionId: 'offer-1', priceRevision: 'a'.repeat(64), savingPence: 200, creditRequiredPence: 200, payablePence: 1800, expiresAt: '2026-10-10T12:01:00.000Z', requiresCustomerConsent: false, state: 'preview' };
const receipt = { ...purchase, receiptId: 'receipt-1', checkoutId: 'checkout-1', branchId: 'branch-1', offerVersionId: 'offer-1', savingPence: 200, creditConsumedPence: 200, payablePence: 1800, completedAt: '2026-10-10T12:00:00.000Z', paymentBasis: 'staff_attestation' };
const price = { ...purchase, sessionCode: 'synthetic-code', purchaseDeclarationId: 'declaration-1', idempotencyKey: 'preview-1', fingerprint: 'local-only' };
const operation = { checkoutId: 'checkout-1', expectedPriceRevision: 'a'.repeat(64), idempotencyKey: 'operation-1', fingerprint: 'local-only' };
const scope = { scopeKey: 'synthetic-session-generation-1', branchId: 'branch-1' };
const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
function setup(overrides: Partial<CreditHttpConfiguration> = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => response({ quote }));
  const authenticate = vi.fn(async () => ({ ...scope, authorization: 'Bearer synthetic-fixture-only' }));
  const isCurrent = vi.fn(() => true);
  const configuration: CreditHttpConfiguration = { enabled: true, baseUrl: 'https://checkout.invalid', scope, authentication: { authenticate, isCurrent }, fetch, requestTimeoutMs: 1000, ...overrides };
  return { configuration, fetch, authenticate, isCurrent, port: createCreditHttpTransport(configuration) };
}
describe('unmounted server-only credit HTTP transport', () => {
  it('defaults disabled and makes no auth or network call without exact activation', async () => {
    const { configuration, fetch, authenticate } = setup();
    for (const enabled of [undefined, false, 'true' as unknown as boolean]) {
      const port = createCreditHttpTransport({ ...configuration, enabled });
      expect(port.mode).toBe('disabled'); await expect(port.preview(price)).rejects.toMatchObject({ kind: 'unavailable' });
    }
    await expect(createCreditHttpTransport().status({ checkoutId: 'checkout-1' })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled(); expect(authenticate).not.toHaveBeenCalled();
  });
  it('requires explicit destination, scope, auth, network and timeout ports', () => {
    const { configuration } = setup();
    for (const field of ['baseUrl', 'scope', 'authentication', 'fetch', 'requestTimeoutMs'] as const) expect(() => createCreditHttpTransport({ ...configuration, [field]: undefined })).toThrow('credit_http_not_configured');
    for (const baseUrl of ['http://checkout.invalid', 'https://user:secret@checkout.invalid', 'https://checkout.invalid/path', 'https://checkout.invalid?token=x', 'https://checkout.invalid#fragment', 'not-a-url']) expect(() => setup({ baseUrl })).toThrow('invalid_credit_base_url');
    expect(() => setup({ baseUrl: 'http://127.0.0.1:8099' })).toThrow();
    expect(setup({ baseUrl: 'http://127.0.0.1:8099', allowInsecureLoopback: true }).port.mode).toBe('http');
  });
  it('sends exact intent with injected server auth and private no-redirect request policy', async () => {
    const { port, fetch, authenticate } = setup(); await expect(port.preview(price)).resolves.toEqual(quote);
    expect(authenticate).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://checkout.invalid/v1/credit/checkouts/preview');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer synthetic-fixture-only', 'Idempotency-Key': 'preview-1' } });
    expect(JSON.parse(init!.body as string)).toEqual({ ...purchase, sessionCode: price.sessionCode, purchaseDeclarationId: price.purchaseDeclarationId });
    expect(init!.body).not.toMatch(/scopeKey|branchId|fingerprint/);
  });
  it('permits explicit preview retry with the same key and rejects changed intent before send', async () => {
    const { port, fetch, authenticate } = setup(); fetch.mockRejectedValueOnce(new Error('private transport diagnostic'));
    await expect(port.preview(price)).rejects.toMatchObject({ kind: 'uncertain', code: 'checkout_outcome_unknown' });
    expect(fetch).toHaveBeenCalledTimes(1);
    await port.preview(price); expect(fetch).toHaveBeenCalledTimes(2); expect(authenticate).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1]!.body).toBe(fetch.mock.calls[1][1]!.body);
    await expect(port.preview({ ...price, sessionCode: 'changed-code' })).rejects.toMatchObject({ code: 'idempotency_conflict' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('never automatically retries or blindly resubmits an uncertain confirmation', async () => {
    const { port, fetch } = setup(); fetch.mockRejectedValueOnce(new Error('private transport diagnostic'));
    await expect(port.confirm(operation)).rejects.toMatchObject({ kind: 'uncertain', code: 'checkout_outcome_unknown' });
    await expect(port.confirm(operation)).rejects.toMatchObject({ kind: 'uncertain', code: 'reconciliation_required' });
    await expect(port.confirm({ ...operation, idempotencyKey: 'replacement-key' })).rejects.toMatchObject({ kind: 'uncertain', code: 'reconciliation_required' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('checks branch and session generation before network, including explicit retries', async () => {
    const { port, fetch, authenticate, isCurrent } = setup(); await port.preview(price);
    authenticate.mockResolvedValueOnce({ ...scope, branchId: 'another-branch', authorization: 'Bearer synthetic-fixture-only' });
    await expect(port.preview(price)).rejects.toMatchObject({ kind: 'auth_denied' });
    isCurrent.mockReturnValue(false);
    await expect(port.preview(price)).rejects.toMatchObject({ kind: 'auth_denied' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not send concurrent confirmations with different keys for the same checkout', async () => {
    const { port, fetch } = setup(); let finish!: (value: Response) => void;
    fetch.mockImplementationOnce(async () => new Promise(resolve => { finish = resolve; }));
    const first = port.confirm(operation);
    await expect(port.confirm({ ...operation, idempotencyKey: 'replacement-key' })).rejects.toMatchObject({ code: 'checkout_request_in_progress' });
    finish(response({ receipt })); await expect(first).resolves.toEqual(receipt);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('reads exact partner status snapshots without a body, query, mutation key or cached result', async () => {
    const { port, fetch, authenticate } = setup();
    fetch.mockResolvedValueOnce(response({ quote: { ...quote, state: 'reserved' }, receipt: null, correction: null }));
    expect((await port.status({ checkoutId: 'checkout-1' })).state).toBe('reserved');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://checkout.invalid/v1/credit/checkouts/checkout-1/status');
    expect(init!.method).toBe('GET'); expect(init!.body).toBeUndefined();
    expect(init!.headers).not.toHaveProperty('Idempotency-Key'); expect(init!.headers).not.toHaveProperty('Content-Type');
    fetch.mockResolvedValueOnce(response({ quote: { ...quote, state: 'completed' }, receipt, correction: null }));
    expect((await port.status({ checkoutId: 'checkout-1' })).receipt).toEqual(receipt);
    expect(fetch).toHaveBeenCalledTimes(2); expect(authenticate).toHaveBeenCalledTimes(2);
  });
  it('does not retry a failed status read or treat elapsed expiry as release', async () => {
    const { port, fetch } = setup(); fetch.mockRejectedValueOnce(new Error('network'));
    await expect(port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'uncertain' });
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockResolvedValueOnce(response({ quote: { ...quote, state: 'reconciliation_required', expiresAt: '2020-01-01T00:00:00.000Z' }, receipt: null, correction: null }));
    expect((await port.status({ checkoutId: 'checkout-1' })).state).toBe('reconciliation_required');
    await expect(port.status({ checkoutId: '../forged?memberId=x' })).rejects.toThrow('invalid_checkout_id');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('discards an old-scope response after account or branch switching', async () => {
    const { port, fetch, isCurrent } = setup();
    fetch.mockImplementationOnce(async () => { isCurrent.mockReturnValue(false); return response({ quote }); });
    await expect(port.preview(price)).rejects.toMatchObject({ kind: 'auth_denied', code: 'staff_scope_changed' });
  });
  it('sanitizes authentication exceptions without sending a request', async () => {
    const { port, fetch, authenticate, isCurrent } = setup();
    authenticate.mockRejectedValueOnce(new Error('private session diagnostic'));
    await expect(port.preview(price)).rejects.toMatchObject({ kind: 'auth_denied', code: 'staff_authentication_unavailable' });
    isCurrent.mockImplementationOnce(() => { throw new Error('private scope diagnostic'); });
    await expect(port.preview(price)).rejects.toMatchObject({ kind: 'auth_denied', code: 'staff_scope_changed' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects out-of-scope, stale and malformed successful payloads', async () => {
    for (const payload of [{ quote: { ...quote, branchId: 'other' } }, { quote: { ...quote, state: 'completed' } }, { quote: { ...quote, memberId: 'private' } }]) {
      const { port, fetch } = setup(); fetch.mockResolvedValueOnce(response(payload));
      await expect(port.preview(price)).rejects.toMatchObject({ kind: 'uncertain' });
    }
    const { port, fetch } = setup(); fetch.mockResolvedValueOnce(response({ quote: { ...quote, state: 'reserved', priceRevision: 'b'.repeat(64) } }));
    await expect(port.reserve(operation)).rejects.toMatchObject({ kind: 'uncertain' });
    fetch.mockResolvedValueOnce(response({ receipt: { ...receipt, checkoutId: 'other-checkout' } }));
    await expect(port.confirm(operation)).rejects.toMatchObject({ kind: 'uncertain' });
  });
  it('bounds response bytes, refuses HTML or redirects, and sanitizes server diagnostics', async () => {
    for (const reply of [new Response('HTML', { headers: { 'content-type': 'text/html' } }), response({ padded: 'x'.repeat(17000) }), response({ code: 'checkout_unavailable', message: 'SQL password details' }, 503)]) {
      const { port, fetch } = setup(); fetch.mockResolvedValueOnce(reply);
      await expect(port.preview(price)).rejects.toMatchObject({ kind: 'uncertain' }); expect(fetch).toHaveBeenCalledTimes(1);
    }
    const { port, fetch } = setup(); const redirected = response({ quote }); Object.defineProperty(redirected, 'redirected', { value: true });
    fetch.mockResolvedValueOnce(redirected); await expect(port.preview(price)).rejects.toMatchObject({ kind: 'uncertain' });
  });
  it('aborts at the configured transport timeout without retrying confirmation', async () => {
    const { port, fetch } = setup({ requestTimeoutMs: 5 });
    fetch.mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); }));
    await expect(port.confirm(operation)).rejects.toMatchObject({ kind: 'uncertain' });
    await expect(port.confirm(operation)).rejects.toMatchObject({ code: 'reconciliation_required' }); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('leaves unimplemented operations unavailable and keeps preview independent', async () => {
    const { port, fetch } = setup(); await expect(port.cancel(operation)).rejects.toMatchObject({ code: 'operation_not_implemented' });
    expect(fetch).not.toHaveBeenCalled();
    expect(readFileSync('src/lib/rewards/credit-integration/http-transport.ts', 'utf8')).toContain("import 'server-only'");
    expect(readFileSync('src/components/rewards/credit-integration/CreditIntegrationPreview.tsx', 'utf8')).not.toContain('http-transport');
  });
});
