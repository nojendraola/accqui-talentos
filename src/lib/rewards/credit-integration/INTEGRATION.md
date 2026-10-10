# Partner credit transport preparation

This directory contains separate local simulation and server-only HTTP adapters.
No route, gateway, environment flag or production component creates the HTTP
adapter. The preview remains mock-only; its controller accepts only simulation
ports. Importing `http-transport.ts` into a client component fails the Next
`server-only` boundary.

## Contract pin

Mutation fields follow `ordinary-checkout-http-draft-v1-20261010`. Additive partner
status follows `ordinary-checkout-partner-status-draft-v1-20261010` from backend
commit `b340ddd3d1891fd4dc183bf75ae6eb8a9fefb0dc`, file
`backend/docs/credit-model/partner-status-http-contract.json`, SHA-256
`009f0a0a1b92377c9de10fd5c7fe90df026f00b62f701cc576a9533f6136db45`.
Backend and partner owners agree this exact draft; main coordinator approved
its freeze in `outputs/Accqui-partner-status-contract-freeze.json` in the main
coordination workspace. The original contract's historical draft label remains
unchanged so its hash stays exact. It is not a mounted or live contract.

`GET /v1/credit/checkouts/:checkoutId/status` returns exactly
`{quote, receipt, correction}`. Internal `state` derives from `quote.state`.
Completed requires the original receipt, voided requires that same receipt plus
its linked correction, and other states require both fields to be null. Expiry
does not release holds or prove that payment failed. This is staff-authorized
partner status, not member/mobile read authorization. The old mutation router
alone continues to refuse status; main owns any later separate router mounting.

## Required injected ports

`createCreditHttpTransport()` is disabled by default. An explicitly enabled
instance requires an approved HTTPS origin, request timeout, fetch implementation,
fixed staff scope and genuine server authentication port. HTTP is accepted only
for an explicitly allowed loopback origin. No port or credential is invented.
Authentication must verify the real session, authorize selected branch access and
supply a scope key that changes across sign-out, account/branch switches and
session replacement. Each call reauthenticates and checks current scope before
and after receiving a response. Backend independently rechecks authorization.

Requests forbid redirects, ambient cookies, caching and referrer delivery.
Responses must be JSON, fit within 16 KiB and pass exact DTO/state/linkage checks.
Raw transport/auth diagnostics never become returned errors. The configured
request timeout is a transport limit, not a membership or reservation lifetime.

## Retry and recovery

Every invocation makes at most one HTTP request, including GET. There are no
automatic retries. Explicit preview/reservation/correction retries must reuse the
same operation key and canonical input. A changed intent with an existing key is
refused locally and must also be refused durably by the backend.

Concurrent or uncertain confirmations cannot be resubmitted through that adapter,
even by supplying a new key. Authorized status/reconciliation must recover them.
These local guards last only for the adapter instance: they are not a durable
operation journal or a substitute for server idempotency after reload/restart.
The operational controller and genuine gateway composition remain future work.

Cancellation, privileged reconciliation and offer publication stay unavailable.
Tests inject synthetic responses and establish no live authentication, database
concurrency, payment or release acceptance.

## Local component browser acceptance

From the repository root, run
`node tests/rewards-boundary/credit-integration-browser.mjs /absolute/output/directory`.
It bundles the existing component, blocks browser network requests and exercises
ordinary and lost-confirmation recovery at 390px and 1280px. It checks retained
receipts, separate corrections, disabled edits during holds, layout overflow,
runtime errors and axe accessibility; screenshots and JSON evidence go to the
supplied directory. This bypasses no real authentication: it renders a component
in isolation, not a Next route or authenticated application shell.
