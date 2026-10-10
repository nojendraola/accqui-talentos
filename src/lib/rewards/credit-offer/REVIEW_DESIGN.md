# Ordinary offer proposal review, local projection

`review-contract.ts`, `review-controller.ts`, `CreditOfferReview.tsx` and its
`CreditOfferReviewClient.tsx` bridge form a separate read-only client state and
display. The controller is disabled unless
`enabled === true`; no application route, gateway or transport constructs it.
The component cannot submit, approve, publish, fund or pay for an offer.

The snapshot is a **proposed local display projection**, not a backend response
contract. Its `draft`, `submitted`, `approved` and `declined` labels need an
explicit future mapping from a frozen server contract. `approved` never means
published, funded, spendable or active. The deliberately narrow projection
does not show offer terms, allocation, publication evidence or customer prices.

An operational read still needs a canonical endpoint that can return submitted
unpublished versions; existing checkout offer lookup selects published eligible
versions only. Main and backend must approve exact DTOs, identity and branch
capabilities, version selection, response privacy and errors. The current portal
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
bridge also hides a prior version during the first render of changed props,
before its layout effect aborts the old request.

All fixtures and tests are synthetic. No backend offer review endpoint, live
allocation read, approval action, transport, persistence or production setting
is supplied by this increment.
