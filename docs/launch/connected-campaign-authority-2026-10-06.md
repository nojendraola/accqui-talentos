# Connected campaign authority — local handoff, 6 October 2026

Assigned worktree: `accqui-connected-campaign-authority-20261006`.
Branch: `ola/connected-campaign-authority-v1`; base: `4d732dd78f05bcea24738caff8c7eafbd95497fb`.
Only owned reminder modules, exclusive scheduled route, messaging007, connected
tests and this document changed. No installs/package/locks, shared sender,
outbox dispatch, marketing dispatch, policy copy, other worktrees or cloud changes.
Required Postgres privilege/RLS/short-transaction guidance informed the SQL;
installed exact Next Route Handler docs and exact [Expo57 reference](https://docs.expo.dev/versions/v57.0.0/)
were inspected. No native application or dependency changes were needed.

## Stable parent integration contract

`src/lib/messaging/rewards-return-reminders-authority-current.ts` exports
`createCurrentReturnReminderAuthority({ environment?, now?, db?, sourceReader?,
contactReader?, permission?, suppression? })`:

- `readCurrent(selection, phase = "dispatch")`: fresh protected SQL approval,
  current API source/account/offer, exact tenant-aware contact, actual current
  permission and SQL marketing suppression. Returns null on any unknown/refusal.
- `selectDue()`: server-owned durable cursor, maximum four pages / 100 candidates
  and 25 accepted recipients; no HTTP/request selector or member session.
- `dispatchCheck`: existing 006 exact outbox inspector plus that `readCurrent`.
  Bind into the parent's existing `createMarketingDispatchCheck({ reminder:
  authority.dispatchCheck })` for the actual shared sender/outbox dispatch checks.
  The same source factory supports admission and dispatch; no second sender.

`src/lib/messaging/rewards-return-reminders-route-current.ts` exports
`createCurrentReturnReminderRoute()`; exclusive Next POST route is
`/api/internal/rewards-return-reminders`. The runtime export uses real default
adapters; dependency injection is offline test tooling, never an HTTP DTO.
Maximum 30-second invocation, fresh per-request deadline gate, maximum 25 rows.
Deadline closes authority before a pending awaited callback can admit new work.
An already-started SQL operation can complete after a timeout; existing 005/006
durable reservation/quarantine rules remain authoritative. No provider is called
by this route. Response exposes aggregate counts only, private/no-store.

The route retains the existing exact Google signature verifier, issuer,
verified service-account email, audience, expiry and repeated post-await caller
checks. POST only, exact URL, no query, no body; no audience/member/campaign/source
selector and no `CRON_SECRET` fallback. No credential JSON path accepted.

Parent-owned shared changes still required before an enabled end-to-end run:

1. Add **exact** `/internal/marketing/return-reminder-source` to the existing
   `createMarketingPermissionServiceFetch` supported path allowlist in
   `marketing-permission.ts`. Its FULL signed Authorization and separate
   X-Serverless-Authorization behavior must remain; no public/member fallback.
   Existing source reader uses this transport directly and currently fails closed
   because the new path is absent. Do not interpret the local tests as completed
   backend source composition.
2. Mount the narrow API POST reader under the existing exact authorized marketing
   service-account router, with strict 2KB JSON, no query and private/no-store.
   Use existing exact member/UID binding, Catalogue saved-partner reader and
   eligible offer / protected Club authority. Do not create a member by reading
   balance, duplicate the ledger or manufacture a saved-offer table/visit.
   The DTO contract below is source-owned and stable.
3. Bind `authority.dispatchCheck` into shared marketing dispatch (the module's
   unbound default correctly refuses reminders). Shared sender/outbox forwarding
   and terminal uncertainty handling already exist in the accepted base; reuse.
4. Add **only** the scheduled path to the Rewards proxy/product route allowlist.
   Currently the dedicated Rewards proxy returns 404 for this internal path.
   Keep Careers/main exclusions and the platform maintenance freeze.

## Private source gateway DTO and real tenant contact reuse

Exact exported schemas: `reminderSourceRequestSchema`,
`reminderSourceResponseSchema` in `rewards-return-reminders-source-current.ts`.
Request (no email, consent, money, balance, membership creation or grant):

```ts
{
  recipient: { memberId: UUID, uid: string },
  campaignId: UUID, campaignVersion: SHA256,
  source: { kind: "saved_offer" | "business_return", id: UUID, version: SHA256,
    partnerId: UUID, offerId: UUID, anchorAt: canonicalUTC }
}
```

Successful response (strict, 2KB, every reference must match):

```ts
{
  contractVersion: 1, recipient: { memberId: UUID, uid: string },
  memberStatus: "active",
  source: { kind, id, version, partnerId, offerId, anchorAt, eligible: true },
  offer: { id: UUID, partnerId: UUID, status: "available", eligible: true }
}
```

IDs/campaign fields are exact lookup/correlation inputs, never authorization.
Return refusal for unknown, mismatched, removed, ineligible, unpublished or closed
source/account/offer, including unavailable or missing protected Club authority.
For `saved_offer`, the base actually persists **saved partners**, not saved offers.
SQL007 records an independently reviewed exact saved-place-to-offer binding;
the API must check the actual favourite `(member_id, partner_id)` and its current
`created_at` against the approved anchor. Removed/recreated favourites fail the
old anchor. Do not accept a request echo or the existence of a SQL007 source row
as evidence that the favourite still exists. For `business_return`, use only an
actual independently approved business-return source with authoritative lineage;
missing implementation denies. A customer redemption/report is not a verified
sale or business confirmation. No source/audience fixtures are seeded.

Contact default is the EXISTING `createRewardsCampaignContactReader` calling
`POST /internal/marketing/contact`. The API's existing `CampaignContactService`
checks member/UID binding before and after exact-tenant Identity Platform
`getUser`, current disabled/emailVerified/email, with a bounded directory read.
It never looks up by email or infers natural-person identity/risk from UID/email.
This worker reuses that real reader; it does not create another Firebase client.
Permission uses existing `/internal/marketing/recipient-permission`; suppression
uses the existing execute-only Cloud SQL marketing reader. Both are repeated
after the final source/contact awaits, then protected approval is read again.
Changed documents, source, contact, approval, revocation or expiry deny.

Source HTTP timeout: 5 seconds including bounded body consumption; redirects,
oversized/malformed/extra fields and wrong references deny. Default transport
is existing ADC service auth. Injected loopback transport in tests uses no cloud
credential and does not prove hosted IAM, real consent or real identity.

## Environment, ports and operator grants

New independent default-off flag: `REWARDS_RETURN_REMINDER_SOURCE_ENABLED=true`
is required in addition to `REWARDS_RETURN_REMINDERS_ENABLED=true`. Neither flag
is approval. Existing policy review `REWARDS_POLICIES_REQUIRE_REVIEW` stays true;
no environment or client boolean replaces the reviewed source policy.

- `REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE`: exact HTTPS full route URL,
  including `/api/internal/rewards-return-reminders`, no port/query/fragment.
- `REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT`: exact approved Google SA
  email; no caller defaults or new account selected here.
- Existing `REWARDS_API_BASE_URL`, `REWARDS_PRIVATE_API_AUDIENCE`,
  `REWARDS_PRIVATE_API_ALLOWED_ORIGINS`,
  `REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE`,
  `REWARDS_PRIVATE_API_TRANSPORT_ENABLED`, `REWARDS_MARKETING_PERMISSION_ENABLED`
  retain their current origin/caller/transport contracts. Audience is untagged;
  permitted API origins belong to that exact service.
- Existing exact Rewards/identity-platform, approved template/supplier/sender,
  current consent documents and independent producer/send gates remain required.
  SQL selector stays exact GCP platform instance/database/runtime and write gates.
- Runtime has no JSON credentials; `GOOGLE_APPLICATION_CREDENTIALS` denies.
  No new ports selected/configured: production origins HTTPS443, local synthetic
  HTTP and PG tests random **127.0.0.1** ports only.

Messaging007 is the only reserved new schema file. It depends on 006, verifies
exact platform DB/migration actor, rejects duplicates, seeds only an empty cursor.
The two protected approval relations have immutable content/version/review/funding
references, explicit approved_at/approved_by and one-way revoked_at. SQL reads
fresh approved versions; runtime cannot approve its own request, change terms,
reinstate, delete, select tables or write source records. No runtime approval
function exists. The exact existing migration owner is the sole SQL writer;
operator approval needs separately authorized, independently reviewed provenance
before that owner records any version. This is a concrete durable storage seam,
not a completed Super Admin approval UX or authority granted to migration inputs.
Do not insert real campaigns or audience rows as a side effect of deployment.

Existing staging/prod platform runtime roles receive EXECUTE only on:

```sql
accqui_runtime.messaging_return_reminder_current_authority(jsonb)
accqui_runtime.messaging_return_reminder_audience_page(integer)
```

No PUBLIC grants, no direct approval-table grants. Forced RLS has only an exact
owner policy. Existing 001–006 function definitions/ACLs remain byte-for-byte
unchanged. New source/campaign joins and source keyset scan have indexes. Network
and Identity Platform waits occur outside SQL transactions. No IAM/cloud grants
were made; current backend tenant getUser permission and exact caller service
authorization remain operator acceptance requirements.

## Verification and remaining true checkpoints

New evidence on this source:

- **146 focused web checks passed** in five files: 26 new connected authority,
  route/deadline, real synthetic loopback HTTP and actual source-policy default-off
  checks; 120 existing affected admission/scheduled/dispatch checks. Mocked ports
  are explicitly synthetic; actual HTTP carries synthetic data only.
- **11 actual disposable PostgreSQL 17.11 checks passed**, zero skipped/failed:
  fresh 001/003/004/005/006 bootstrap + 007, actual restricted roles,
  rollback/duplicate/wrong-actor denial, unchanged prior function bytes/ACLs,
  execute-only/no runtime self-approval, empty/no phantom audience, current
  projections/mismatch denial, committed source/campaign revocation on separate
  runtime connections, immutable terms/anchors/no reinstatement/deletion,
  expiry/not-due and concurrent durable cursor pages. No old huge suite rerun.
- Scoped ESLint and whole-web TypeScript passed, exit 0. A fixture initially gave a future campaign equal start/end;
  corrected fixture passed. Initial sandbox blocked Docker/socket access before
  resource creation; authorized local-only runs succeeded.
- Cached immutable PG image `sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24`;
  fresh task-labelled tmpfs cluster/network/empty Docker config were removed
  exactly after every run; no persistent volume or synthetic rows remain.
- Temporary web dependency-cache symlink removed before commit; dependency
  targets, manifests and locks unchanged. Staged whitespace checks passed.

Commands use Node22 and the existing read-only cache, no installation:

```sh
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.rewards.config.ts --configLoader runner --no-cache tests/rewards-boundary/connected-campaign-authority.test.ts tests/rewards-boundary/connected-campaign-default-off.test.ts tests/rewards-boundary/rx-reminder-dispatch-default-off.test.ts tests/rewards-boundary/rx-reminder-dispatch.test.ts tests/rewards-boundary/rewards-return-reminders.test.ts
/opt/homebrew/opt/node@22/bin/node tests/rewards-boundary/connected-campaign-postgres-local.ts
/opt/homebrew/opt/node@22/bin/node node_modules/typescript/bin/tsc --noEmit --incremental false
```

Before enabled end-to-end acceptance: complete the four parent bindings above,
review/apply/accept exact hosted007 grants and restore behavior, establish genuine
campaign/source/offer/Club and funding review, approved copy/template/supplier and
consent, exact scheduler identity/cadence, receipt/source/claim retention and
erasure/reconciliation procedure. No cadence, amounts, caps, budget, dates,
supplier policy, consent, visited business, natural identity or risk was invented.
Cross-service revocation and provider invocation remain non-atomic; no instant
distributed revocation claim. This patch preserves provider uncertainty rules,
essential mail independence, unticked explicit opt-in and all financial/rent
invariants. Rent evidence's 12-calendar-month/individual-exception rule is outside
messaging retention and unchanged. No real mail, data, award, funding, migration,
activation, IAM/DNS, push, PR, main merge or production deployment occurred.

Owned files: messaging007; three new `rewards-return-reminders-*-current.ts`
modules; exclusive route; existing scheduled module (credential gate only);
four connected-campaign test/launcher files; this handoff. Total **11 files**.
