import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/font/google', () => ({ Archivo: () => ({ variable: 'font-test' }) }));
// The Events catalogue is outside this test: no event-service calls or booking checks.
vi.mock('@/components/marketing/rewards-home/HomepageEvents', () => ({ HomepageEvents: () => null }));
import { RewardsEventsHomepage } from '@/components/marketing/rewards-home/RewardsEventsHomepage';
import { HomeNavigation, TicketExample } from '@/components/marketing/rewards-home/HomeExperience';

describe('public Rewards app-first consistency', () => {
  it('explains the new credit model and routes customer CTAs to app guidance', () => {
    const html = renderToStaticMarkup(<RewardsEventsHomepage />);
    expect(html).toContain('5%');
    expect(html).toContain('subject to earning limits');
    expect(html).not.toContain('£100');
    expect(html).toContain('30-day membership');
    expect(html).toContain('credit released monthly');
    expect(html).toContain('/rent-rewards#get-the-app');
    for (const old of ['/auth/signup', '/auth/signin', '/app/discover', '1,500', 'zero points', 'POINTS', 'Points', 'points']) expect(html).not.toContain(old);
  });
  it('retains Events, partner and Careers public destinations', () => {
    const html = renderToStaticMarkup(<RewardsEventsHomepage />);
    for (const route of ['/events', '/partners', '/careers', '/privacy', '/terms']) expect(html).toContain(route);
    expect(html).toContain('£0 Accqui booking fee');
    expect(html).toContain('Book on the Accqui website');
  });
  it('keeps navigation app-first and removes the misleading ticket-points toggle', () => {
    const nav = renderToStaticMarkup(<HomeNavigation />);
    expect(nav).toContain('/rent-rewards#get-the-app');
    expect(nav).not.toContain('/auth/');
    const ticket = renderToStaticMarkup(<TicketExample />);
    expect(ticket).toContain('£24.00');
    expect(ticket).toContain('£0.00');
    expect(ticket).not.toContain('role="switch"');
    expect(ticket).not.toContain('points');
    expect(ticket).not.toContain('−£5.00');
  });
});
