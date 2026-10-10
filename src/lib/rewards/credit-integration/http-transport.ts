import 'server-only';
import { CreditClientError, disabledCheckoutAdapter, type CheckoutPort } from './contracts';
import { checkoutHttpIntent, previewHttpIntent, statusHttpIntent, type HttpIntent, type ReadHttpIntent } from './http-intent';
import { decodeCheckoutFailure, decodeCorrectionEnvelope, decodeQuoteEnvelope, decodeReceiptEnvelope, decodeStatusEnvelope } from './http-response';

/** Scope keys are supplied by genuine server authentication and must change on
 * sign-out, account/branch switching or session replacement. Never persist them. */
export type StaffScope = Readonly<{ scopeKey: string; branchId: string }>;
export interface StaffAuthenticationPort {
  authenticate(): Promise<(StaffScope & { authorization: string }) | null>;
  isCurrent(scope: StaffScope): boolean;
}
export type HttpCheckoutPort = Omit<CheckoutPort, 'mode'> & { readonly mode: 'disabled' | 'http' };
export type CreditHttpConfiguration = {
  enabled?: boolean;
  baseUrl?: string;
  scope?: StaffScope;
  authentication?: StaffAuthenticationPort;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
  allowInsecureLoopback?: boolean;
};
const unavailable = (code = 'credit_http_not_configured') => new CreditClientError('unavailable', code);
const uncertain = () => new CreditClientError('uncertain', 'checkout_outcome_unknown');

/** No environment activation, default network implementation, credentials or
 * automatic retry. This factory is not mounted by any route or preview UI. */
export function createCreditHttpTransport(configuration: CreditHttpConfiguration = {}): HttpCheckoutPort {
  if (configuration.enabled !== true) return { ...disabledCheckoutAdapter({ featureEnabled: false, serverGatewayConfigured: false }), mode: 'disabled' };
  const { authentication, fetch: request, requestTimeoutMs } = configuration;
  if (!authentication || !request || !configuration.baseUrl || !configuration.scope?.scopeKey || !configuration.scope.branchId
    || !Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs! <= 0 || requestTimeoutMs! > 60_000) throw unavailable();
  const scope: StaffScope = Object.freeze({ ...configuration.scope });
  let origin: URL;
  try { origin = new URL(configuration.baseUrl); } catch { throw unavailable('invalid_credit_base_url'); }
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback && configuration.allowInsecureLoopback === true))
    || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') throw unavailable('invalid_credit_base_url');
  // Each key remains bound to the original canonical request, including after
  // network uncertainty. Auth is checked anew on every explicit retry.
  const operations = new Map<string, { intent: string; pending: boolean; confirmationUncertain: boolean }>();
  const uncertainConfirmations = new Set<string>();
  const pendingConfirmations = new Set<string>();

  function assertCurrent() {
    try { if (authentication!.isCurrent(scope)) return; } catch { /* Auth diagnostics never cross this boundary. */ }
    throw new CreditClientError('auth_denied', 'staff_scope_changed');
  }
  async function json(response: Response): Promise<unknown> {
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) throw uncertain();
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
    try {
      while (true) {
        const part = await reader.read(); if (part.done) break;
        length += part.value.byteLength;
        if (length > 16_384) { await reader.cancel(); throw uncertain(); }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw uncertain(); }
  }
  async function send<T>(operation: string, intent: HttpIntent | ReadHttpIntent, decode: (payload: unknown) => T): Promise<T> {
    assertCurrent();
    let session;
    try { session = await authentication!.authenticate(); } catch { throw new CreditClientError('auth_denied', 'staff_authentication_unavailable'); }
    if (!session || session.scopeKey !== scope.scopeKey || session.branchId !== scope.branchId
      || !session.authorization || session.authorization.length > 8192 || /[\r\n]/.test(session.authorization)) throw new CreditClientError('auth_denied', 'staff_scope_changed');
    assertCurrent();
    if (operation === 'confirm' && uncertainConfirmations.has(intent.path)) throw new CreditClientError('uncertain', 'reconciliation_required');
    if (operation === 'confirm' && pendingConfirmations.has(intent.path)) throw unavailable('checkout_request_in_progress');
    const body = intent.method === 'POST' ? intent.body : undefined;
    const operationKey = intent.method === 'POST' ? `${operation}:${intent.headers['Idempotency-Key']}` : null;
    const fingerprint = JSON.stringify([intent.path, body]);
    const previous = operationKey ? operations.get(operationKey) : undefined;
    if (previous && previous.intent !== fingerprint) throw new CreditClientError('refused', 'idempotency_conflict');
    if (previous?.pending) throw unavailable('checkout_request_in_progress');
    if (previous?.confirmationUncertain) throw new CreditClientError('uncertain', 'reconciliation_required');
    const record = previous ?? { intent: fingerprint, pending: false, confirmationUncertain: false };
    if (operationKey) operations.set(operationKey, record);
    record.pending = true;
    if (operation === 'confirm') pendingConfirmations.add(intent.path);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), requestTimeoutMs);
    try {
      const url = new URL(intent.path, origin).href;
      const response = await request!(url, { method: intent.method, headers: { ...intent.headers, Authorization: session.authorization, Accept: 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: abort.signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (abort.signal.aborted || response.redirected || (response.url && response.url !== url)) throw uncertain();
      const payload = await json(response);
      assertCurrent();
      if (abort.signal.aborted) throw uncertain();
      if (response.status !== 200) throw decodeCheckoutFailure(response.status, payload);
      return decode(payload);
    } catch (error) {
      // An attempted confirmation can only be recovered by an authorized status
      // read/reconciliation. Never blindly resubmit it, even with a stable key.
      if (operation === 'confirm') { record.confirmationUncertain = true; uncertainConfirmations.add(intent.path); }
      if (error instanceof CreditClientError) throw error;
      throw uncertain();
    } finally { clearTimeout(timer); record.pending = false; pendingConfirmations.delete(intent.path); }
  }
  function scoped<T extends { branchId: string; checkoutId: string }>(value: T, checkoutId?: string): T {
    if (value.branchId !== scope.branchId || (checkoutId && value.checkoutId !== checkoutId)) throw uncertain();
    return value;
  }
  const notImplemented = async (): Promise<never> => { throw unavailable('operation_not_implemented'); };
  return {
    mode: 'http',
    preview: async input => send('preview', previewHttpIntent(input), payload => {
      const value = scoped(decodeQuoteEnvelope(payload));
      if (value.state !== 'preview' || value.purchaseTotalPence !== input.purchaseTotalPence || value.eligibleSubtotalPence !== input.eligibleSubtotalPence || value.excludedSubtotalPence !== input.excludedSubtotalPence) throw uncertain();
      return value;
    }),
    reserve: async input => send('reserve', checkoutHttpIntent('reserve', input), payload => {
      const value = scoped(decodeQuoteEnvelope(payload), input.checkoutId);
      if (value.state !== 'reserved' || value.priceRevision !== input.expectedPriceRevision) throw uncertain(); return value;
    }),
    confirm: async input => send('confirm', checkoutHttpIntent('confirm', input), payload => scoped(decodeReceiptEnvelope(payload), input.checkoutId)),
    markUnknown: async input => send('unknown', checkoutHttpIntent('unknown', input), payload => {
      const value = scoped(decodeQuoteEnvelope(payload), input.checkoutId);
      if (value.state !== 'reconciliation_required' || value.priceRevision !== input.expectedPriceRevision) throw uncertain(); return value;
    }),
    void: async input => send('void', checkoutHttpIntent('void', input), payload => {
      const value = decodeCorrectionEnvelope(payload); if (value.checkoutId !== input.checkoutId) throw uncertain(); return value;
    }),
    status: async input => send('status', statusHttpIntent(input.checkoutId), payload => {
      const value = decodeStatusEnvelope(payload); scoped(value.quote, input.checkoutId); return value;
    }),
    cancel: notImplemented,
  };
}
