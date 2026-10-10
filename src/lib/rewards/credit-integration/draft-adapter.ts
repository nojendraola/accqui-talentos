/** Injected LOCAL fixture executor only. Does not use fetch or live credentials.
 * This maps the frozen transport draft; server auth and actual gateway remain absent. */
import { CreditClientError, type CheckoutPort } from './contracts';
import { previewHttpIntent, checkoutHttpIntent, type HttpIntent } from './http-intent';
import { decodeCheckoutFailure, decodeCorrectionEnvelope, decodeQuoteEnvelope, decodeReceiptEnvelope } from './http-response';
export interface LocalFixtureExecutor {
  readonly kind: 'local_fixture';
  execute(intent: HttpIntent): Promise<{ status: number; payload: unknown }>;
}
export function createDraftFixtureAdapter(environment: { NODE_ENV?: string; ACCQUI_CREDIT_MODEL_PREVIEW?: string }, executor: LocalFixtureExecutor): CheckoutPort {
  if (environment.NODE_ENV === 'production' || environment.ACCQUI_CREDIT_MODEL_PREVIEW !== 'true' || executor.kind !== 'local_fixture') throw new CreditClientError('unavailable', 'fixture_adapter_disabled');
  async function reply(intent: HttpIntent) {
    const response = await executor.execute(intent);
    if (response.status !== 200) throw decodeCheckoutFailure(response.status, response.payload);
    return response.payload;
  }
  const unavailable = async (): Promise<never> => { throw new CreditClientError('unavailable', 'operation_not_implemented'); };
  return { mode: 'simulation',
    preview: async request => decodeQuoteEnvelope(await reply(previewHttpIntent(request))),
    reserve: async request => decodeQuoteEnvelope(await reply(checkoutHttpIntent('reserve', request))),
    confirm: async request => decodeReceiptEnvelope(await reply(checkoutHttpIntent('confirm', request))),
    markUnknown: async request => decodeQuoteEnvelope(await reply(checkoutHttpIntent('unknown', request))),
    void: async request => decodeCorrectionEnvelope(await reply(checkoutHttpIntent('void', request))),
    status: unavailable, cancel: unavailable,
  };
}
