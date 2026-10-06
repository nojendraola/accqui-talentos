# Connected merchant loyalty web handoff — 6 October 2026

Assigned clean base `4d732dd` (accepted main `e953744` included), branch
`ola/connected-loyalty-web-v1`. Only new owned loyalty paths are changed.
Parent owns shared navigation/config/composition/OpenAPI and final integration.
No dependency/package/lock, shared shell, referral, admin, migration or backend
edits. The API contract was coordinated before implementation with Aristotle
`01a112b5-d564-71c1-b045-b9d8b37202bc`; its accepted bounded implementation is
`287af4c474bfbe37dde7d537fed3cfc792da502c` in its assigned API worktree.

## Implemented connections

`/app/loyalty` and `/partners/portal/loyalty` use their existing modern member
and partner layouts, approved CSS, existing current Identity Platform session
verification, business assignments/workspace and private API transport. The
membership card reuses the actual `RenterClubMembership` component and its
existing live profile/balance/status reads. No fixture, commercial value,
identity, reward status or approval is generated in runtime code. A fresh UUID
identifies a new draft only; it does not approve or publish it.

The server flag `REWARDS_MERCHANT_LOYALTY_ENABLED` is enabled only by exact
`"true"`, otherwise disabled before auth/HTTP. A missing/malformed response,
authority/transport outage or 503 is unavailable, never an invented empty list
or inferred disabled feature. Reads/writes reauthorize the current session;
business reads and writes recheck the exact active assignment, with writes
limited to owner/manager. Missing/cross-origin provenance rejects mutations in
addition to Next's built-in Server Action checks. All responses are strict DTOs,
bounded at 1 MiB and a 10-second read/transport deadline; redirects and non-200
successes are rejected. Downstream error bodies are cancelled, not displayed.

Member progress uses the API's actual verified-rent gate, frozen version,
recorded stamps and earned entitlement. Two explicit loyalty clicks (open,
staff-ready confirm) enter the existing Club confirmation/show/honour path
`/app/local-offers/:redemptionId`; navigation adds a third click. Issuance is
never automatic on render/open/cancel. Pending disables repeats, expiry removes
the form, and failed/uncertain writes never redirect or display confirmation.
Uncertain retries keep the exact entitlement, the API's durable replay key.
Issued activation is explicitly separate from business honour.

The partner editor selects actual own-business offer names/IDs and exact
service-calculated reward fingerprints. New commercial fields are blank,
enabled defaults false, and limits review is unticked. Revisions create another
immutable version; enrolled terms are not overwritten. Saving records an
authorized merchant review only. No publish, funding or points-award control
exists. Publication still requires an independent durable current exact-digest
SuperAdmin review and protected reward provisioning in the original API.

The source-history panel uses the latest 100 actual non-loyalty Club honours,
pseudonymous membership references and real audit event IDs. Unknown source
state refuses progress. Owner/manager must explicitly choose valid/refunded/
revoked and review the benefit; no default decision or automatic write.
Refunded/revoked states are terminal, read-only and cannot be restored here.
Failed writes leave the displayed stored state unchanged. Retry forms retain
the selected event/decision or commercial draft, but require a new explicit
review acknowledgement after each response. A durable success asks for a
history reload, and does not claim a verified sale or guarantee a reward.

## Exact private API contract consumed

No query parameters on these private requests. UUIDs are validated; version
and policy limits are explicit integers; timestamps are canonical
`YYYY-MM-DDTHH:mm:ss.sssZ`; fingerprints are lowercase SHA256 hex64. Arrays
are bounded at 100; duplicate program-version/source/offer IDs are refused.

| Path | Request | HTTP 200 response |
| --- | --- | --- |
| GET `/v1/loyalty/programs` | none | `{rentVerified:boolean,items:MerchantLoyaltyProgress[]}` |
| POST `/v1/loyalty/programs/:programId/redeem` | `{entitlementId:UUID,version:positiveInteger}` | `{item:LoyaltyEntitlement}`; must be issued with exact nonnull Club redemption ID |
| GET `/v1/web/partners/:partnerId/loyalty` | none | `{items:PolicyView[]}` |
| PUT same | `{program:MerchantProgram,reviewValidUntil:canonicalUTC}` | `{item:PolicyView}` matching submitted program and review expiry |
| GET partner loyalty `/offer-options` | none | `{items:[{offerId:UUID,title:string,status:'draft'|'active'|'paused'|'expired',loyaltyProtected:boolean,termsDigest:hex64,validTo:'YYYY-MM-DD'}]}` |
| GET partner loyalty `/sources` | none | `{items:[{sourceEventId:UUID,redemptionId:UUID,membershipReference:'AQ-<UUID>',offerId:UUID,honouredAt:canonicalUTC,state:'valid'|'refunded'|'revoked'|'unknown',revision:nonnegativeInteger}]}` |
| POST partner loyalty `/sources/:sourceEventId` | `{state:'valid'|'refunded'|'revoked'}` | `{item:{sourceEventId:UUID,state,revision:positiveInteger}}` matching event/decision/revision |

`MerchantLoyaltyProgress` is exactly `{programId,version,partnerId,
membershipReference,threshold,stamps,terms,endsAt,entitlements}`. Each
`LoyaltyEntitlement` is `{id,cycle,earnedAt,expiresAt,status:'entitled'|'issued',
redemptionId:UUID|null}`. Issued iff redemptionId is nonnull. False rent gate
requires empty items. Entitlements must fit recorded cycles/program end.

`MerchantProgram` is exactly `{programId,version,partnerId,qualifyingOfferId,
rewardOfferId,rewardOfferTermsDigest,threshold,maxRewardsPerMember,
maxRewardsTotal,rewardValiditySeconds,startsAt,endsAt,terms,enabled,
sourcePolicy}`. Bounds: threshold 1–1000, member limit 1–100, total limit
1–1,000,000, validity 1–31,536,000 seconds, terms 1–4000 characters without
ASCII controls; member limit ≤ total and threshold × member limit ≤ 10,000.
Qualifying and reward IDs must differ. `sourcePolicy` is fixed, not editable:

```json
{
  "qualifyingActivity": "business_confirmed_club_benefit",
  "rewardActivities": "exclude_loyalty_issued_benefits",
  "refundOrRevocation": "block_unissued_rewards_and_further_stamps",
  "closure": "deny_activity_and_issue_preserve_history",
  "unknown": "deny"
}
```

`PolicyView` is `{program,termsDigest,merchantReview:{id,reviewedAt,validUntil},
superAdminReview:same|null,published:boolean}`. Merchant review is mandatory;
publication is a recorded fact, not proof that roles/reviews remain current.
GET source unknown state has revision0; other states have positive revisions.
POST accepts no client revision, member, offer, spend or approval assertion.

API error contract: invalid_request400, authentication_required401, forbidden/
verified_member_required/rent_verification_required403, not_found404,
conflict409, loyalty_unavailable503. Web uses status-only redacted refusal;
the genuine rent gate is separately read before redemption, not inferred from
email, UID, ledger or a client boolean. Unknown writes require history checks.

## Focused receipts

Node22 with the approved pre-existing web dependency cache; no install. Final
focused boundary run: **96/96**, no skips/failures: strict contracts23,
server actions14, actual credential/private-transport boundaries with synthetic
verifier/HTTP51, page/dashboard8. Final offline Chromium component run:
**10/10**, no skips/failures. Chromium bundles the actual owned React components
in memory, intercepts every request, and refuses unmocked server dependencies;
only synthetic action outcomes/identities/offers are supplied by test files.

Browser proof covers explicit redemption clicks, no write on render/cancel,
pending controls, exact uncertain replay, expiry, off/unverified controls,
blank commercial fields, frozen revisions, preserved draft/offer pins after
refusal, explicit source decisions/terminal refusal, no optimistic history,
keyboard focus, ≥44px action targets and 320/390/768/1440px no-overflow checks.
It is not full Next Server Action wire, hosted authentication, live API/PG/RLS,
genuine rent/identity/funding or production acceptance proof. No older huge
suite was rerun or historical count added. API worker owns its separate PG/HTTP
receipts; those are not included in this worker's 106 checks.

Whole-web `tsc --noEmit --incremental false`, scoped ESLint and staged whitespace
checks passed. Read repository instructions/required central/domain receipts,
cached Next Server Action/form documentation and exact Expo57 reference before
implementation. No SQL work was performed by this web worker. Early Chromium
sandbox launch was refused; a scoped offline-only escalation permitted actual
execution. A source form-reset regression was found and corrected, with retry
and commercial-selection preservation assertions. Contexts/browser are closed
by the tests; all bundles are memory-only. The exact `node_modules` symlink to
`accqui-public-policies-v1/node_modules` is removed before commit; its target
was never changed. No persistent test database, browser profile or fixture is
created in this worktree.

## Owned file inventory (20 new files)

- `src/lib/rewards/merchant-loyalty-contract.ts`
- `src/lib/rewards/merchant-loyalty-transport.ts`
- `src/lib/rewards/merchant-loyalty-partner.ts`
- `src/app/app/loyalty/page.tsx`
- `src/app/app/loyalty/actions.ts`
- `src/app/partners/portal/loyalty/page.tsx`
- `src/app/partners/portal/loyalty/actions.ts`
- `src/components/rewards/loyalty/MemberLoyalty.tsx`
- `src/components/rewards/loyalty/LoyaltyRedeem.tsx`
- `src/components/rewards/loyalty/PartnerLoyalty.tsx`
- `src/components/rewards/loyalty/PartnerLoyaltyEditor.tsx`
- `src/components/rewards/loyalty/PartnerLoyaltySources.tsx`
- `src/components/rewards/loyalty/merchant-loyalty.css`
- `tests/rewards-boundary/connected-loyalty-fixture.ts`
- `tests/rewards-boundary/connected-loyalty-contract.test.ts`
- `tests/rewards-boundary/connected-loyalty-actions.test.ts`
- `tests/rewards-boundary/connected-loyalty-transport.test.ts`
- `tests/rewards-boundary/connected-loyalty-pages.test.ts`
- `tests/rewards-boundary/connected-loyalty-browser.test.ts`
- This handoff document.

## Remaining true checkpoints — no production activation

1. Parent integrates these bounded commits and its existing default-off member/
   partner nav edits; shared files were not modified here. Parent mounts the API
   worker's strict member/partner/admin routers with current verified identity
   resolution and current SQL roles, existing private transport, exact flag and
   authenticated-before-parser routing. Partner PUT bound32KB; member/admin/
   source mutation bound4KB. Use the API composition handoff, not a new gateway.
2. Parent reviews original044/047 plus assigned050 schema/narrow grants and
   provenance admission. No database migration was executed by this worker.
   SuperAdmin exact-digest review/publication/revocation workflow remains the
   parent's admin integration scope, not a merchant-controlled publish button.
3. Separate reviewed activation must preserve the existing Club feature and
   confirmation/honour path as well as loyalty; this worker does not enable
   either flag. Commercial thresholds/caps/dates/benefits and real source
   decisions require authorized business choices and current independent
   SuperAdmin approval, never fixture values, environment approval or checkbox
   authority. Full-stack authenticated acceptance remains to be executed after
   composition, with genuine authority under the separately approved workflow.

£1=1 point, 1500/month, one award/member/month, one existing ledger, verified
rent, zero lifetime pilot cap, SuperAdmin referral choices and 12-calendar-month
rent-evidence retention plus individual exceptions are unchanged. Reports and
customer declarations/redemptions remain unverified sales. No main/remote push,
PR, deployment, real awards, funding, mail, IAM, DNS or production data action.
Parent-native message delivery is unavailable to this child in the exposed
tools; this durable owned handoff and final result carry the stable contract.
