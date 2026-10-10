import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublicNav } from '@/components/marketing/PublicNav';

const catalogue = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/rewards/public-catalogue', () => ({ getPublicPartner: catalogue.get, publicPartnerHref: (partner: { id: string }) => `/rent-rewards/partners/${partner.id}` }));
vi.mock('@/components/rewards/CatalogueRefresh', () => ({ CatalogueRefresh: () => null }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));
import PublicPartnerPage from '@/app/rent-rewards/partners/[partnerId]/page';
import PublicCatalogueRedirect from '@/app/discover/page';
import WaitlistPage, { metadata as waitlistMetadata } from '@/app/waitlist/page';

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
describe('remaining public Rewards acquisition', () => {
  it('uses app information for Rewards but preserves Careers sign-in navigation', () => {
    vi.stubEnv('ACCQUI_PRODUCT_SURFACE', 'rewards');
    vi.stubEnv('NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE', 'rewards');
    expect(renderToStaticMarkup(<PublicNav />)).toContain('/rent-rewards#get-the-app');
    expect(renderToStaticMarkup(<PublicNav />)).not.toContain('/auth/signin?next=/app');
    vi.stubEnv('ACCQUI_PRODUCT_SURFACE', 'careers');
    vi.stubEnv('NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE', 'careers');
    expect(renderToStaticMarkup(<PublicNav />)).toContain('/auth/signin?next=/portal');
  });
  it('keeps published partner/offer terms while routing customer actions to app guidance', async () => {
    catalogue.get.mockResolvedValue({ state: 'ready', partner: { id: 'test-partner', name: 'Fixture business', category: 'Food', tint: '#ffffff', locations: [], offers: [{ id: 'test-offer', partnerId: 'test-partner', partnerName: 'Fixture business', category: 'Food', tint: '#ffffff', title: 'Fixture offer', type: 'discount', terms: 'Original published fixture conditions' }] } });
    const html = renderToStaticMarkup(await PublicPartnerPage({ params: Promise.resolve({ partnerId: 'test-partner' }) }));
    expect(html).toContain('Original published fixture conditions');
    expect(html).toContain('/rent-rewards#get-the-app');
    expect(html).toContain('App availability and offer guidance');
    for (const old of ['/auth/signup', '/auth/signin', '#live-rewards', 'zero points']) expect(html).not.toContain(old);
  });
  it('redirects discovery to an existing app-information anchor', () => {
    expect(() => PublicCatalogueRedirect()).toThrow('REDIRECT:/rent-rewards#get-the-app');
  });
  it('keeps the legacy waitlist route informational until app availability is confirmed', () => {
    const html = renderToStaticMarkup(<WaitlistPage />);
    expect(html).toContain('/rent-rewards#get-the-app');
    expect(html).toContain('Earlier issued vouchers keep their applicable conditions');
    expect(html).not.toContain('/auth/signup?next=/app');
    expect(html).not.toContain('online offer redemptions');
    expect(waitlistMetadata.description).toContain('Official app download links are pending');
  });
});
