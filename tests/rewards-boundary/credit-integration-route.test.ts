import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND'); } }));
import CreditIntegrationPreviewPage from '@/app/partners/portal/credit-integration-preview/page';
afterEach(() => vi.unstubAllEnvs());
describe('credit integration preview route guard (not live authentication)', () => {
  it('refuses production even with the preview flag enabled', () => {
    vi.stubEnv('NODE_ENV', 'production'); vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', 'true');
    expect(() => CreditIntegrationPreviewPage()).toThrow('NEXT_NOT_FOUND');
  });
  it('refuses missing, false and non-exact flags outside production', () => {
    vi.stubEnv('NODE_ENV', 'test');
    for (const flag of [undefined, 'false', '1', 'TRUE']) {
      vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', flag); expect(() => CreditIntegrationPreviewPage()).toThrow('NEXT_NOT_FOUND');
    }
  });
  it('returns only the fixture component with exact nonproduction activation', () => {
    vi.stubEnv('NODE_ENV', 'test'); vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', 'true');
    expect(CreditIntegrationPreviewPage().type.name).toBe('CreditIntegrationPreview');
  });
});
