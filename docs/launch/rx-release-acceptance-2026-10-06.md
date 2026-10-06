# Bounded local release acceptance — Stream 6

Superseding parent integration: accepted web main
`e953744471912e82d752a4b973fe0470f152eb24` and backend main
`b07a833a81e1e2cae1cbd20b04909fd14d093755` are now merged locally. The driver
verifies those ancestors and pins genuine Wallet 041. Only evidence barrier 045
remains an unresolved source sequence gap. Historical partial-worker receipts
below are not the current composition; use the central six-stream handoffs for
the latest frozen receipt. Source integration still does not authorize release.

Assigned branch `codex/rx-release-acceptance-20261006`, exact web base
`15cd78760dee2a683781ce233924aa7a632319e2`. Only new
`tests/integration/rx-runtime-*` and this handoff belong to this increment.
Parent composition/configuration/routes/grants/packages, other workers' tests
and central handoff are untouched. No installation, full build, push, PR,
hosted migration, cloud mutation, provider call, real award or mail occurred.

## Run the existing seams, without rebuilding them

Entry point: `tests/integration/rx-runtime-acceptance.mjs`, Node22 only.
The dedicated synthetic Vitest config never inherits the live Supabase
`vitest.integration.config.ts`. Test names use `.spec.*` so that runner's
`**/*.test.ts` glob cannot collect these checks accidentally. Each test/compiler
process has a 60-second bound; individual Vitest checks have a 5-second bound.
Credentials and inherited feature selectors are absent from child environments.
Native backend fetch/socket/HTTP/TLS attempts are blocked and counted; web fetch
is blocked. Vitest's dotenv discovery is disabled. Private reader/SQL ports are
bounded synthetic doubles.

Provide the permitted read-only web dependency cache with a temporary ignored
`node_modules` symlink. The backend import hook resolves packages from the
existing API cache without a link or installation. Neither link nor cache/build
artifacts belong in the commit. Vitest uses runner config loading and no cache.

From this assigned checkout (explicit source roots can point to read-only
worker/integration checkouts; tests/tooling still run in this checkout):

```sh
/opt/homebrew/opt/node@22/bin/node tests/integration/rx-runtime-acceptance.mjs --backend-root ../accqui-sx-api-integration-20261006
/opt/homebrew/opt/node@22/bin/node tests/integration/rx-runtime-acceptance.mjs --backend-root ../accqui-sx-api-integration-20261006 --inventory-only
```

`--web-root <checkout>` selects the actual web source for aliases and scoped
TypeScript. By default it is the checkout containing this harness. Backend
defaults to the sibling `accqui-sx-api-integration-20261006`. Missing protection
or dispatch seam files fail before tests: select roots containing those workers'
final integrated implementations. Inventory-only accepts partial snapshots and
reports missing files. No worker code is copied or reconstructed by the driver.
Scoped TypeScript first uses normal source resolution, then resolves missing
bare packages from this harness's permitted real dependency cache. A read-only
source checkout need not keep its own temporary dependency link. No shim types
or relaxed compiler checks are used.

The receipt fingerprints source/migration bytes and rejects changes to the
inventoried inputs during execution. It reports HEAD and dirty state separately
from source hashes. A dirty snapshot is never described as exact committed
release proof. Missing evidence/referral composition files produce
`synthetic_pass_partial_composition_release_blocked`; complete inventoried
source still produces `synthetic_pass_release_blocked`. Both retain
`releasePermitted: false` and all operational gates.

## Concrete seam coverage

| Check | What the local driver proves | What it does not prove |
| --- | --- | --- |
| Default execution ports/startup | Actual imported composition has no default providers; evidence/referral opt-in refuses before missing artifacts/SQL/network | Hosted runtime/provider authority or a successful enabled runtime |
| Ordinary/protected Club boundary | Public quote→activate succeeds for an ordinary zero-point offer; missing verified rent refuses; an old ordinary quote plus a loyalty-shaped key cannot activate/replay a subsequently protected offer; unknown protection fails closed | Real PostgreSQL trigger/RLS/concurrency, earned entitlement issuance or merchant approval |
| Report links/export | Actual portal frame links Reports only with both exact-true selectors; export is not a navigation/prefetch link; real POST route reauthorizes each request and refuses revoked access privately | Hosted Next navigation, real login, genuine business roles or CSV acceptance |
| Reminders/dispatch | Actual checked-in review requirement denies admission, durable reminder dispatch and retries before source/claim/provider work, even with exact-true flags | Approved policy, live audience/scheduler, expiry/revocation races or delivered mail |
| Referral missing authority | Actual factory cannot acquire resources or manufacture readiness without parser-owned reviewed/current authorities | A live approval register/protocol, natural-person/risk source or funding |
| Evidence mount inventory | Parent source placement ahead of the terminal challenge router, with hashes; startup guard remains | Parent-owned HTTP/sink tests or distributed read lifecycle proof |
| Proposed migrations | Unique numbers, immutable prior pins and exact new-file hashes in one inventory | Application, SQL/ACL/RLS/restore or hosted coexistence acceptance |

The report layout is invoked and rendered as a server contract with synthetic
identity and local anchor/font substitutes. It is not a Next E2E/browser run.
The repository executes real public methods against a query double; its commit
and rollback counters are model observations, never actual PostgreSQL proof.

## Verification receipt and integration boundary

Final focused development snapshot: **7 backend + 12 web = 19 synthetic checks
passed**, zero failures/skips, and scoped TypeScript passed. That run selected
read-only `accqui-rx-loyalty-protection-20261006` and
`accqui-rx-reminder-dispatch-20261006`. The final exit-0 run selected dirty
loyalty source at `c570fbc` and clean committed reminder source at
`bb8f40d510f849530811a40573c1a5be2b51e00b`; before/after inventory was stable.
The output correctly identified a partial composition snapshot: that loyalty
checkout lacked the parent's evidence route/transports and referral diagnostic. A complete
parent-composed run remains required after its source commits land. No exact
integrated passing receipt is invented from these disjoint checks.

Initial runs covered 5/11 existing seam checks. Scoped compiler setup initially
referenced absent generated `next-env.d.ts`; removing that unnecessary root fixed
it. The final compiler checks only new TS roots plus actual transitive imports
without generating Next files or weakening project settings. One lint finding
named a local builtin handle `module`; it was renamed without behavior change.
One refresh passed all 19 checks but failed TypeScript when the web worker
removed its dependency link after committing. The cache-resolution host fixed
that tooling assumption; a subsequent complete driver run exited 0.
Final lint/whitespace and commit results are returned with the worker completion.

Read-only migration observations after the first worker commits arrived (byte
inventory only, not a composed or applied migration batch):

| File | Source state | SHA-256 |
| --- | --- | --- |
| `046_prepaid_receipt_use_guard.sql` | Prepaid HEAD `cc518da` with subsequent **dirty migration edits**; not frozen commit bytes | `b68847445b0b98aa2205a1b936e2bc932a183cbea45435b05ce749d77460429f` |
| `047_merchant_loyalty_protected_offers.sql` | Loyalty HEAD `c570fbc`, new file uncommitted | `fcae2fad7290cff5fdd41e6ffc242026da32ce165c7b4c2296d5a037bea34197` |
| `006_return_reminder_dispatch.sql` | Reminder HEAD `bb8f40d`, clean | `983e4b23e5dfecf5e51704b0b7e9a0e059983ba5e232d2704b79e9def9373a46` |

At parent backend HEAD `db796fa`, source inventory confirmed the evidence mount
before the terminal router and startup guard before SQL acquisition, but 046/047
and the protected-Club binding were not integrated. Its rewards missing-number
list through reservation 047 was `[41,45,46,47]`. Worker snapshots distinguish
the pending 046/047 inputs from intentional unresolved gaps `[41,45]`. Rerun the
inventory against final composed commits; these observations accept no release.

Read both original six-stream integration receipts before implementation.
Historical 191 backend / 261+10 web / full webpack build and actual disposable
PG17 receipts were not repeated or added to this driver's counts. Parent reports
7 evidence HTTP + 5 startup checks; those tests remain parent-owned. Parent also
reports static preflight **42 passed / 1 failed** for absent reserved 041. This
is source/static evidence, not SQL execution or a hosted migration result.
Parent separately reports 22 connected HTTP/GCS checks against `06860eb` plus
one then-uncommitted test change, and 25 API contract checks. These are not added
to the driver's 19 checks. Read-only inspection subsequently observed that test
change committed as `db796fa`; this worker has not rerun that suite.

## Exact remaining operational gates

1. Review backend ancestry separately: base
   `8465c95ae27e2b03df7d7cd64ce925d03c943ee5` is the independent Wallet PR54
   candidate, **not accepted backend main**. Parent confirms upstream backend
   main `55d95da` and web main `1216529`. No Wallet ancestry is accepted by this
   driver or bundled as a side effect of these tests.
2. Resolve the genuine reviewed reserved 041 source. It is **absent at c570fbc**;
   that six-stream source contains 001–040 and 042–044. Keep 042–044 unchanged.
   Evidence 045 is also absent: no genuine writer-coordination barrier was
   produced. Preserve prepaid 046 and loyalty 047 reservations. The inventory
   distinguishes intentional unresolved 041/045 gaps from 046/047 files not yet
   present in a selected parent snapshot and reports all missing numbers through
   those reservations. No placeholders, historical renumbering or contiguous
   deployment batch is authorized.
3. Freeze/review all final worker commits, proposed 046/047 and messaging 006,
   hashes, migration order, strict nonowner roles and exact grants/provisioning.
   Run combined actual disposable PostgreSQL acceptance for the new batch and
   preserve existing economics/ledger/whole-receipt/month uniqueness. Prior
   001–040 + 042–044 coexistence does not cover this new batch or resolve 041.
   Evidence transport `deda52b` is implemented and default-off; it adds no 045
   migration and does not supply the genuine writer-coordination protocol.
4. Evidence: genuine distributed lifecycle/revocation barrier, cancellation-safe
   GCS/HTTP sink, retention/erasure, account closure and approved hosted
   identity/session/current-staff grants, replay/refusal/rollback acceptance.
   The startup refusal remains until separately reviewed providers exist.
5. Club: accept catalogue predicates before cursor/DISTINCT pagination to hide
   protected offers; reviewed reward marking/provisioning before publication;
   current transaction-bound merchant policy/source/deadline authority;
   authenticated scope/API/UI bindings; retention/erasure and hosted
   closure/refund/expiry/honour/rollback acceptance.
6. Sponsored/prepaid rent: reviewed eligibility/timing rules and binding to the
   existing funded award path, reciprocal whole-receipt/month duplicate
   exclusion, lifecycle/retention, exact source and hosted acceptance. No second
   ledger or salted fingerprint/uniqueness bypass is permitted.
7. Referrals: `7c9d73f` supplies diagnostics only (parent integration `24930f2`).
   Current approval protocol/register and natural-person/risk sources remain
   unavailable. Supply independently reviewed real providers with retained
   provenance, immutable terms/amounts/caps/manifest pins, approved pool/funding,
   campaign timing and hosted session/staff/revocation/award/replay/uncertainty
   acceptance. A configured diagnostic is never live readiness or permission.
8. Reports: real GCP session/private ingress, current two-business role/isolation
   and revocation, genuine same-origin POST download and rollback on approved
   resources. Local layout/source checks do not satisfy these.
9. Reminders: genuine scheduled caller and bounded server audience/source;
   dispatch-time durable expiry/campaign/offer/source/cancellation/closure
   checks plus current consent/suppression, including retries and late waits;
   reviewed schedule/windows/contact caps/templates/suppliers/funding where
   applicable; retention/erasure and accountable uncertain-outcome handling.
   New worker dispatch code alone does not approve policy or live sending.
10. Separately approve exact hosted migration resources/operator authority,
    recoverable backup/restore and temporary-grant cleanup, immutable release
    images, hosted acceptance/quiescence, rollback and controlled activation.
    All activation selectors remain off. This handoff authorizes none of those.

The requested PostgreSQL skill's privilege/RLS/short-transaction guidance
informed the explicit inventory/proof boundary. Exact Expo 57 and installed
Next Route Handler/Vitest guides were read; no native app or dependency change
was needed. No formal security scan is claimed.
