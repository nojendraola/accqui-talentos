'use client';

import type { OfferReviewSnapshot, OfferReviewStage } from '@/lib/rewards/credit-offer/review-contract';

export type OfferReviewView =
  | { state: 'disabled' }
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; snapshot: OfferReviewSnapshot }
  | { state: 'denied' }
  | { state: 'unavailable' };

export type CreditOfferReviewProps = Readonly<{
  view: OfferReviewView;
  /** Retries an injected read. This component never starts a request itself. */
  onRefresh?: () => void;
}>;

const stageLabels: Record<OfferReviewStage, string> = {
  draft: 'Draft',
  submitted: 'Submitted for approval',
  approved: 'Approved',
  declined: 'Declined',
};

export function CreditOfferReview({ view, onRefresh }: CreditOfferReviewProps) {
  return <section aria-labelledby="credit-offer-review-title" className="partner-panel">
    <h2 id="credit-offer-review-title">Ordinary offer proposal review</h2>
    <p role="note">Read-only local proposal display. This is not a live offer or a publication confirmation.</p>
    {view.state === 'disabled' && <p role="status" aria-live="polite">Proposal review is disabled.</p>}
    {view.state === 'idle' && <div role="status" aria-live="polite"><p>No proposal has been requested for review.</p>
      {onRefresh && <button type="button" onClick={onRefresh}>Load review</button>}</div>}
    {view.state === 'loading' && <p role="status" aria-live="polite">Loading proposal review…</p>}
    {view.state === 'denied' && <p role="alert">You do not have access to this proposal review.</p>}
    {view.state === 'unavailable' && <div role="alert">
      <p>Proposal review is unavailable. No offer details can be shown right now.</p>
      {onRefresh && <button type="button" onClick={onRefresh}>Retry review</button>}
    </div>}
    {view.state === 'ready' && <div role="status" aria-live="polite">
      <h3>{view.snapshot.title}</h3>
      <dl>
        <div><dt>Version ID</dt><dd>{view.snapshot.versionId}</dd></div>
        <div><dt>Revision</dt><dd>{view.snapshot.versionRevision}</dd></div>
        <div><dt>Branch ID</dt><dd>{view.snapshot.branchId}</dd></div>
        <div><dt>Approval stage</dt><dd>{stageLabels[view.snapshot.approvalStage]}</dd></div>
      </dl>
      <p>Stage describes this proposal record only. It does not make the offer live.</p>
      {onRefresh && <button type="button" onClick={onRefresh}>Refresh review</button>}
    </div>}
  </section>;
}
