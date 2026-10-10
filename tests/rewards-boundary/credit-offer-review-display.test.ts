import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CreditOfferReview, type OfferReviewView } from '@/components/rewards/credit-offer/CreditOfferReview';
import { offerReviewViewForSelection } from '@/components/rewards/credit-offer/CreditOfferReviewClient';
import type { OfferReviewSnapshot } from '@/lib/rewards/credit-offer/review-contract';

const snapshot: OfferReviewSnapshot = {
  partnerId: 'partner-1',
  branchId: 'branch-2',
  benefitKind: 'ordinary',
  versionId: 'version-3',
  versionRevision: 'revision-4',
  title: 'Ordinary lunch offer',
  approvalStage: 'submitted',
};
const north = { partnerId: snapshot.partnerId, branchId: snapshot.branchId, scopeKey: 'scope-1' };

function render(view: OfferReviewView, onRefresh?: () => void) {
  return renderToStaticMarkup(createElement(CreditOfferReview, { view, onRefresh }));
}

describe('ordinary offer proposal review display', () => {
  it('shows only a local proposal warning and the allowed snapshot fields when ready', () => {
    const html = render({ state: 'ready', snapshot });
    expect(html).toContain('Read-only local proposal display');
    expect(html).toContain('not a live offer');
    for (const value of [snapshot.title, snapshot.branchId, snapshot.versionId, snapshot.versionRevision, 'Submitted for approval']) {
      expect(html).toContain(value);
    }
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain(snapshot.partnerId);
    expect(html).not.toMatch(/<button|<form|<a\s/);
  });

  it.each([
    [{ state: 'disabled' }, 'Proposal review is disabled.'],
    [{ state: 'idle' }, 'No proposal has been requested for review.'],
    [{ state: 'loading' }, 'Loading proposal review'],
    [{ state: 'denied' }, 'You do not have access'],
    [{ state: 'unavailable' }, 'Proposal review is unavailable.'],
  ] as const)('renders %s without leaking offer details', (view, message) => {
    const html = render(view);
    expect(html).toContain(message);
    expect(html).not.toContain(snapshot.title);
    expect(html).not.toContain(snapshot.versionId);
    expect(html).not.toMatch(/<button|<form|<a\s/);
    expect(html).toContain(view.state === 'denied' || view.state === 'unavailable' ? 'role="alert"' : 'role="status"');
  });

  it('offers an explicit read only on idle, ready or unavailable when provided', () => {
    const refresh = () => {};
    expect(render({ state: 'idle' }, refresh)).toContain('Load review</button>');
    expect(render({ state: 'ready', snapshot }, refresh)).toContain('Refresh review</button>');
    expect(render({ state: 'unavailable' }, refresh)).toContain('Retry review</button>');
    for (const state of ['disabled', 'loading', 'denied'] as const) {
      expect(render({ state }, refresh)).not.toContain('<button');
    }
  });

  it('renders values as text and displays only a bounded approval-stage label', () => {
    const html = render({ state: 'ready', snapshot: {
      ...snapshot,
      title: '<script>alert(1)</script>',
      versionId: '" onmouseover="alert(1)',
      approvalStage: 'approved',
    } });
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Approval stage</dt><dd>Approved</dd>');
    expect(html).toContain('does not make the offer live');
  });

  it('hides the old ready snapshot on the first render with a newly selected version', () => {
    const view = offerReviewViewForSelection({ status: 'ready', snapshot }, 'version-8', north, true);
    expect(view).toEqual({ state: 'idle' });
    const html = render(view);
    expect(html).not.toContain(snapshot.title);
    expect(html).not.toContain(snapshot.versionId);
  });

  it('hides a ready snapshot before a reused bridge applies a changed scope', () => {
    const state = { status: 'ready', snapshot } as const;
    const newScopeKey = { ...north, scopeKey: 'scope-2' };
    const otherBranch = { ...north, branchId: 'branch-9' };
    expect(offerReviewViewForSelection(state, snapshot.versionId, newScopeKey, false)).toEqual({ state: 'idle' });
    expect(offerReviewViewForSelection(state, snapshot.versionId, otherBranch, true)).toEqual({ state: 'idle' });
    expect(offerReviewViewForSelection(state, snapshot.versionId, north, true)).toEqual({ state: 'ready', snapshot });
  });

  it('has no request, mutation, storage, payment or legacy command wiring', () => {
    const source = readFileSync('src/components/rewards/credit-offer/CreditOfferReview.tsx', 'utf8');
    expect(source).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|\/api\/|useActionState|['"]use server['"]|legacy|href=|onSubmit=|\bpublish\s*\(|\bpayment\b|\ballocation\b|\bfunding\b/i);
  });
});
