'use client';

import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { CreditOfferReview, type OfferReviewView } from './CreditOfferReview';
import type { OfferReviewController, OfferReviewState } from '@/lib/rewards/credit-offer/review-controller';

const disabledServerState: OfferReviewState = Object.freeze({ status: 'disabled' });

export function offerReviewViewForSelection(state: OfferReviewState, versionId: string): OfferReviewView {
  if (state.status === 'ready' && state.snapshot.versionId !== versionId) return { state: 'idle' };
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
  useLayoutEffect(() => { controller.selectVersion(versionId); }, [controller, versionId]);
  const refresh = useCallback(() => { void controller.load(versionId); }, [controller, versionId]);
  // The render guard hides A immediately when a reused component receives B,
  // before the layout effect has invalidated A's in-flight request.
  const view = offerReviewViewForSelection(state, versionId);
  return <CreditOfferReview view={view} onRefresh={refresh} />;
}
