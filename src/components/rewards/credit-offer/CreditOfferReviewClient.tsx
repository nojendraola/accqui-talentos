'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { CreditOfferReview, type OfferReviewView } from './CreditOfferReview';
import type { OfferReviewController, OfferReviewState } from '@/lib/rewards/credit-offer/review-controller';

const disabledServerState: OfferReviewState = Object.freeze({ status: 'disabled' });

function asView(state: OfferReviewState): OfferReviewView {
  return state.status === 'ready'
    ? { state: 'ready', snapshot: state.snapshot }
    : { state: state.status };
}

/** The caller must inject the disabled-by-default controller and exact version.
 * This bridge supplies no authority, network endpoint or automatic request. */
export function CreditOfferReviewClient({ controller, versionId }: Readonly<{
  controller: OfferReviewController;
  versionId: string;
}>) {
  const subscribe = useCallback((notify: () => void) => controller.subscribe(notify), [controller]);
  const getSnapshot = useCallback(() => controller.state, [controller]);
  const state = useSyncExternalStore(subscribe, getSnapshot, () => disabledServerState);
  const refresh = useCallback(() => { void controller.load(versionId); }, [controller, versionId]);
  return <CreditOfferReview view={asView(state)} onRefresh={refresh} />;
}
