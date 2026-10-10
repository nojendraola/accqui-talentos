# Ordinary offer proposal review, local projection

`review-contract.ts`, `review-controller.ts`, `review-canonical-adapter.ts`,
`CreditOfferReview.tsx` and its
`CreditOfferReviewClient.tsx` bridge form a separate read-only client state and
display. The controller is disabled unless
`enabled === true`; no application route, gateway or transport constructs it.
The component cannot submit, approve, publish, fund or pay for an offer.

The snapshot is a **local display projection**, not the backend response
contract. The disabled canonical backend read returns an exact seven-field
`snapshot` with `proposalStage`; the adapter maps that one field to the local
`approvalStage` and rejects unexpected fields or mismatched partner, branch or
version. Its `draft`, `submitted`, `approved` and `declined` values are display
labels. `approved` never means
published, funded, spendable or active. The deliberately narrow projection
does not show offer terms, allocation, publication evidence or customer prices.

The canonical read shape is frozen, but its route is unassigned and unmounted;
genuine session, selected-branch and capability authority and the backing SQL
read are still absent. The adapter accepts only an injected version-only request
function and defaults off. It does not choose a URL or construct a fetch. The
backend contract specifies a private, no-store response for every outcome,
including errors. Existing checkout offer lookup selects published eligible
versions only. The current portal
defaults to a first active business; that selection must never be supplied to
this review. The caller must select one explicit authorized credit branch and
one version. Legacy business/location IDs do not prove credit branch access.

The injected authority port is an interface, not authentication. A real adapter
must use current trusted session and selected-branch authority; recheck at the
innermost dispatch gate after IAM or any asynchronous preparation, then again
before accepting a decoded result. The controller's local abort and generation
checks clear old data after an account or branch switch, but cannot authorize
server reads or prove cancellation of work already dispatched.
The bridge makes only deliberate user-triggered reads. Its owner must call
`switchScope` on account or branch change and `dispose` when the controller's
lifetime ends.
Changing the selected version clears the prior result before a new read; the
bridge hides a prior version or scope during the first render of changed props,
before its layout effect aborts the old request. The scope comparison includes
the opaque scope key, so an A→B→A session change cannot reuse a prior result.

The adapter accepts only the backend's exact success envelope or documented
status/code pairs. A 401 or 403 maps to a local denied state; 400, 404, 503,
malformed responses and network failure show a generic unavailable state.
Neither response messages nor unrecognized fields enter the displayed state.

All fixtures and tests are synthetic. No mounted backend offer review endpoint, live
allocation read, approval action, transport, persistence or production setting
is supplied by this increment.
