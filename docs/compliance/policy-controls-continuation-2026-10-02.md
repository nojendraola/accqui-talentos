# Policy controls continuation — implemented locally, not a production release

Owner: Codex, with separate navigation and messaging agents. Date: 2 October 2026.
Web branch: `codex/rewards-public-policies-v1`, following `bfab308`.
API branch: `codex/rewards-policy-controls-api-v1`, lifecycle commit `032e98d`.
The earlier consent/policy receipts remain historical; this document records
the follow-up. No push, merge, hosted migration, IAM, email, payment, evidence
deletion, staging activation or production deployment occurred in this follow-up.

## Implemented

### Return navigation

The proxy removes any client-supplied preferences hint and supplies only a
bounded, sanitized hint for GET/HEAD onboarding navigation. The signed-out member
layout validates that exact hint before preserving it through sign-in. It does
not authorize access. Unsafe, ambiguous or external destinations fall back to
`/app`. Feature-off behavior and Careers cookie-refresh logic remain unchanged.
This fixes the direct signed-out preferences limitation in the previous receipt.
The normal authentication checks remain mandatory.

### Email opt-out and sender checks

The existing GCP outbox and all core direct/retry sender wrappers now check a
server-owned message classification. Essential requested-service/account/ticket
messages do not depend on promotional consent. Unreviewed templates fail closed
on Rewards. Legacy Careers behavior is preserved. The legacy admin raw-provider
sample/test action is refused entirely on Rewards or inconsistent product builds;
it cannot serve as an opt-in bypass.

Promotional dispatch requires exact enablement, completed policy review, a bound
approved document-set digest, GCP storage, a valid recipient-bound unsubscribe
link, current explicit recipient/member consent and suppression checks. It
rechecks opt-out after the permission lookup and on every provider retry. A queued
old grant or an admin boolean is never authority. Failed/unknown permission is
not a sent row and is not automatically resurrected.

**The production permission reader is deliberately not yet wired.** Existing
members have no proven immutable verified-contact binding for a background
dispatcher, and `/member-consents/me` requires the member's own session. Do not
borrow a member session, link identities by email, or grant workers receipt-table
access. Setting `REWARDS_MARKETING_ENABLED=true` alone still cannot send.
Campaign callers must also supply trusted member context and generate the signed
unsubscribe URL before the background bridge can be accepted.

The new unsubscribe capability uses purpose/audience-bound AES-GCM encryption
and separate HKDF/HMAC keys; it does not expose an address as plain/base64 URL
data. GET/page render never mutates state. Explicit signed-out POST requires a
valid token and durable GCP read → write → confirming read before success. Errors
are generic, private/no-store and no-referrer; no address or token is echoed in
the response. HTML confirmation uses the official logo, modern paper/green/ink
styling and reduced-motion support. Invalid/storage-failed responses never claim
the preference changed. Support remains available without login.

### GCP marketing-only suppression migration

`infra/gcp/sql/messaging/004_marketing_suppression.sql` is **hosted-unapplied**.
SHA-256: `5539838861daae5e20f074c5c65ffcde1dae14789165aba6632855cef7b1d930`.

It adds a private FORCE-RLS marketing-only table and exactly two v1 runtime
functions. Runtime roles receive EXECUTE only, not direct table/helper access.
Private definer functions use qualified names and an empty search path. Only
the exact observed legacy reason `unsubscribe` ceases to block essential mail;
hard bounces, complaints and every unknown reason remain delivery blocks.
A later hard block can strengthen an old unsubscribe, never the reverse.

Apply after existing messaging migrations/ACL repair; rerunning 003 afterward
would revoke the new functions. Existing 001 migration approvals/runners must
NOT silently apply 004. An approved resource-bound migration registry/checksum
plan and target-instance preflight are required before any hosted application.
This migration touches the GCP messaging store only, not Careers/Supabase rows.

Configuration needed only after review and approved rollout:

```text
REWARDS_MARKETING_ENABLED=false
REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN=https://rewards.accqui.com
REWARDS_MARKETING_UNSUBSCRIBE_KEY=<server-only Secret Manager value; never commit>
REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256=<accepted exact manifest byte digest>
```

The key is canonical base64url for 32 bytes, kept server-only. No key was created
or configured. Tokens expire after at most 365 days; this is a capability TTL,
not a consent or retention period. Review key rotation and recovery for existing
links before sending. Decide consent/suppression retention separately.

### Rent evidence lifecycle

The paired API adds unapplied migration 028 and an exact-true, default-off,
API-only `REWARDS_EVIDENCE_LIFECYCLE_ENABLED` capability. A shared coordinator
covers upload settlement, twelve calendar months after the first final trusted
decision, per-record holds, generation-bound deletion claims and atomic audit
acknowledgment for both scheduler and account cleanup. The old day-count/name-only
executor was removed in source, not quiesced in hosted revisions. Unknown outcomes,
unsettled uploads, missing finality/generation and active overdue holds block purge.
No old upload timestamp is promoted into finality. Late account closure cannot
restore points/access. See the paired API runbook and machine-readable receipt.

## Latest local validation

| Check | Result / boundary |
| --- | --- |
| Web unit | 2,082 passed in 137 files |
| Web boundary | 877 passed in 54 files; mocked providers, not hosted proof |
| Backend default | 656 passed; no hosted opt-in suites |
| Consent/lifecycle PG17 | 20 passed with actual restricted API role; 259 grant checks |
| Marketing suppression PG17 | 8 passed with actual restricted runtime role; fresh cache-only tmpfs database |
| Browser policies | 28 desktop/Pixel 7 checks passed on task-owned localhost dev server; keyboard/axe/cookie/draft navigation |
| Web/application and e2e TypeScript | Passed |
| Backend TypeScript | Passed |
| Scoped lint | Passed; one pre-existing API unused-catch warning |
| Trust gate / whitespace | Passed |
| Web webpack build | Passed; local artifact only, not a deployed image |
| API/worker bundle | Passed; missing root Expo base warning without borrowed dependencies |

The sandbox initially blocked local backend HTTP sockets; unchanged tests passed
with localhost access. A local build stalled under restricted process access;
only that verified task-owned process was stopped. A retry waited for its build
lock to clear, then the webpack build succeeded with normal process access.
Five byte-identical generated ` 2` type files were moved, not deleted, to
`/private/tmp/accqui-generated-types-gCnmri`; no tracked user source was removed.
The paired API's temporary root dependency link was removed. Docker resources
were exact task-owned containers/networks with no persistent volume or real data.
The task-only browser build folder was moved to
`/private/tmp/accqui-policy-browser-artifacts-q0WKca`; the automatic temporary
tsconfig entries were reverted and standard generated types refreshed.

Logs: `/private/tmp/accqui-policy-web-unit-final-20261002.log`,
`/private/tmp/accqui-policy-web-boundary-accepted-20261002.log`,
`/private/tmp/accqui-policy-web-build-accepted-20261002.log`,
`/private/tmp/accqui-policy-browser-final-20261002.log`,
`/private/tmp/accqui-policy-controls-backend-final-sockets-20261002.log`.

## Remaining gates — do not claim complete or enable blindly

1. Publish only reviewed policies with exact page/manifest reconciliation, supplier
   arrangements and per-asset rights scope. Review flag remains true. Local tests
   are neither legal certification nor full accessibility certification.
2. Decide the separate consent receipt/suppression retention and erasure schedule.
3. Implement and accept the trusted recipient/current-consent background bridge
   and campaign member/unsubscribe context before any promotional email.
4. Authorize and wire support/admin hold review/release and individual statutory
   erasure assessment; the repository alone is not an operator console.
5. Reconcile historical/no-upload evidence without inventing a generation, absent
   object or final decision. Verify bucket metadata access, version/soft-delete
   and backup expiry; quiesce old hosted cleanup before any destructive activation.
6. Resolve the previously documented isolated session-cookie IAM checkpoint with
   narrow evidence/approval, not a broad project grant. Re-run hosted auth and
   enabled consent journeys only after its actual cause is resolved.
7. Approved additive staging migration/default-off immutable deployment, exact
   hosted acceptance and rollback, then separately scoped production release.

Careers, Property AI, move-in, banking, visits, Events financial authority, rent
earning economics and production data/traffic remain unchanged. PostgreSQL skill
guidance informed lock order, short transactions, RLS and bounded private grants;
Supabase guidance was used to preserve the separate legacy Careers boundary.
