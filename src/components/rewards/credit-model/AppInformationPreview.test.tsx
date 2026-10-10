import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppInformationPreview } from './AppInformationPreview';

vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));
import AppInformationPreviewPage from '@/app/rewards/app-information-preview/page';
import RentRewardsLanding, { generateMetadata } from '@/app/rent-rewards/page';

afterEach(() => vi.unstubAllEnvs());
describe('app-first information preview', () => {
  it('shows approved model restrictions without customer web account or checkout links', () => {
    const html = renderToStaticMarkup(<AppInformationPreview partnerHref="/partners" />);
    for (const text of ['5% of eligible verified rent', 'subject to earning limits', '30-day membership', 'released monthly', 'locked until eligible rent reverification', 'completed purchases count as actual savings', 'completed qualifying purchase', 'cannot be withdrawn or transferred']) expect(html).toContain(text);
    expect(html).not.toContain('£100');
    expect(html).toContain('href="/partners"');
    for (const prohibited of ['/auth/', 'href="/app', '<form', 'apps.apple.com', 'play.google.com', 'cashback', 'cash back']) expect(html).not.toContain(prohibited);
    expect(html).toContain('Official download link will appear here when available');
    expect(html).toContain('Event tickets are booked separately on the Accqui website.');
  });
  it('renders public information in production without a preview flag or customer web actions', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', 'false');
    const html = renderToStaticMarkup(RentRewardsLanding());
    expect(html).toContain('App availability');
    expect(html).toContain('Events');
    expect(html).toContain('For businesses');
    for (const text of ['Development preview', 'Fictional', '/auth/', 'href="/app', '<form', 'Sign in', 'Join free', 'points']) expect(html).not.toContain(text);
    expect(generateMetadata().description).toContain('subject to earning limits');
  });
  it('refuses production even with preview enabled', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', 'true');
    expect(() => AppInformationPreviewPage()).toThrow('NOT_FOUND');
  });
  it('refuses without the explicit preview flag and renders only when opted in', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', 'false');
    expect(() => AppInformationPreviewPage()).toThrow('NOT_FOUND');
    vi.stubEnv('ACCQUI_CREDIT_MODEL_PREVIEW', 'true');
    expect(renderToStaticMarkup(AppInformationPreviewPage())).toContain('App availability');
  });
});
