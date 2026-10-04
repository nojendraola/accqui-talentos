# Campaign owner-review packet — 3 October 2026

Status: **PENDING OWNER DECISION; sending remains fail-closed.** This packet records
local source inspection and exact hashes, not owner approval, legal certification,
provider acceptance, published-page parity or a release permit.

Base: `3fb14989c24996eaf02635d9d3c445467491607c`, inspected clean before creating
`codex/campaign-approval-boundary-20261003-b95426b7` in a separate worktree.
Scope: the offline checker, its focused tests and this packet. Main owns CI,
runtime configuration, hosted writes, merge/push, deployment and traffic.
Policy version is `2026-10-02`; `REWARDS_POLICIES_REQUIRE_REVIEW` remains **true**.
The checker always exits 1 and reports `ownerAuthorityVerified`,
`legalCertification`, `launchReady`, `sendPermitted` and `configurationChanged`
as false, including when supplied evidence matches.

## What the local audit establishes

The existing checker already rejects revoked decisions, expired/future reviews,
stale/future revocation snapshots, duplicate JSON keys, source/version drift,
draft hashes presented as approved pages, and changed policy/template bytes.
It reuses the existing policy preflight and review bundle. No campaign UI,
producer, dispatcher, consent system or renderer is rebuilt.

One artifact-validity gap was reproduced: a renewed template digest allowed a
subject containing surrounding whitespace or C0/DEL controls to produce
`LOCAL_EVIDENCE_MATCHES`, although the existing production `campaignDraft`
rejects that subject. The checker now rejects these artifacts with
`TEMPLATE_BYTES_INVALID`. The regression failed before the fix; the integration
test checks the same seven inputs against the actual production draft validator
and checker. This tightens artifact validity without authenticating approval or
authorizing delivery.

Source inspection also confirms that `/terms` and `/privacy` redirect to the
Rewards documents only when the Rewards surface is selected and the source
review gate is false. At this head the gate is true. The `/legal/[document]`
renderer labels its documents as drafts. A matching source file or draft digest
therefore cannot establish what was approved or published at a canonical URL.
Hosted state was not inspected in this assignment.

## Exact current source hashes

SHA-256 below covers each file's original bytes, without normalization. The eight
rows in the first table are exactly the checker's `SOURCE_PATHS`; they match the
specified base and remain unchanged by this contribution. They are source pins,
not hashes of approved policy pages or a campaign render.

| Source / asset | SHA-256 |
| --- | --- |
| `src/lib/legal/rewards-policies.ts` | `a433a3d2c3a2638e48a02dd64b11e32676cb9e8b24767720fab98fe617d34a57` |
| `src/lib/email/rewards-promotional-template.ts` | `513f94a8a6e537199daf9e14d8972b4986fc3b978f431b3e134dd3a22c3a9b81` |
| `src/lib/email/templates.ts` | `366870a773cdd4e4fb3b8f6b869f7ae54b47a620d61dc9216ff620241f6ce0fb` |
| `src/lib/messaging/rewards-campaign-producer.ts` | `adc5a6141b148ca63861c123dbc52f237e017c875a63216a969ee0fc730e438b` |
| `src/lib/messaging/marketing-dispatch.ts` | `04de5b19178014bbd5160c00b1e374d486e37e01655b349b250d14924db2aea8` |
| `src/lib/messaging/marketing-unsubscribe.ts` | `837f089e61fb49d2e276cd9c6dfe598dd92110e7368aa001d4ed867dd0d1643e` |
| `src/lib/messaging/rewards-campaign-admin.ts` | `3cd1482bce8a5ebc784bef13c16b324f1ed536295fbbbad37915d813e9e2191c` |
| `public/logo-lockup-ink-on-white.png` | `f2a296040562077ceec2f07b5841d95ee9635dd48a67788abcbd6292b01c4288` |

These additional hashes identify the inspected verification and route source.
The checker row includes this contribution's validity fix. The route-source
hashes are context for Main's publication review, not new decision-schema fields.

| Artifact | SHA-256 |
| --- | --- |
| `scripts/gcp/campaign-policy-approval.mjs` | `b55415d3ec6713ec2dfd179be3839d08c088bec52c6465550f694f6f9c1ceff3` |
| `scripts/gcp/policy-release-preflight.mjs` | `f56e4560b1a5b885258012629200d88af91aef0cbb4a3bc93b51affb407069ee` |
| `scripts/gcp/policy-owner-review-bundle.mjs` | `09928ede574bc744a9ab8a311d64f3025e858ba03dc27bd63ff59ee49604c599` |
| `docs/compliance/campaign-policy-approval-v2.contract.json` | `dd4d0fc70bd5f26158a886c1f5ecc9d73dc0cda996861fed6f5feabdfe312460` |
| `src/app/terms/page.tsx` | `3d75920c8891986a95288fd60937a9b181e6da058113105b01379e8dd99ff4e3` |
| `src/app/privacy/page.tsx` | `fd8fdd3e658dc19c99a6ca572a39d10d5fc916f3e54b6400cf0fc30b44432763` |
| `src/app/legal/[document]/page.tsx` | `e4dbcf4b4532edd43aa0bed7a219f5c2284ca580e13964e5225dc6ab5ea17b91` |

## Current draft artifact digests — never approval pins

The existing review-bundle serialization is `accqui-policy-json-utf8-v1`: compact
`JSON.stringify({sourceVersion,title,summary,sections})` in that key order,
preserving strings and section order, UTF-8 without BOM or trailing newline.
The existing CLI computed these exact current draft digests. They are not HTML,
approved page bytes or evidence of publication; the checker explicitly refuses
them as approved page hashes.

| Purpose | Canonical URL | DRAFT SHA-256 |
| --- | --- | --- |
| `terms_acceptance` | `/terms` | `d29ad7fca36cda05a9efaf3dd52ecadb7410abcb46795eae21cea4563426c43e` |
| `privacy_acknowledgement` | `/privacy` | `df3aa610a10064cc3abd7d4d70983cca43b2cb1fc8d532f729abd9dc4a4479a7` |
| `promotional_email` | `/legal/marketing` | `ffce1dfe6335afb4f50246915b0587ee6d31e02bc1a176d915fe7e44f91beb11` |

Approved manifest, approved page, independently captured actual page, reviewed
campaign render, actual campaign render, owner-decision and current revocation
snapshot hashes are all **unknown / not supplied**. No campaign copy or origin
has been chosen here. A renderer-source digest or synthetic test render cannot
replace the exact template digest for an actual owner-reviewed campaign.

## Inputs the actual owner must provide and Main must verify

Use the existing [input contract](../compliance/campaign-policy-approval-v2.contract.json)
and [operator instructions](../compliance/campaign-policy-approval-v2.md). Keep
evidence references opaque; actual identities, recipient data, credentials,
contracts and rights documents belong in the separately controlled review
process, not this packet, CLI arguments or commit.

1. **Authority and timing:** actual authorized owner review of the exact copy;
   `ownerReviewRef` and `authorityEvidenceRef`; actual `reviewedAt` and exclusive
   `expiresAt`; exact current policy version and all eight source pins. Main must
   authenticate the references. A file's `status: "owner-reviewed"` is an assertion.
2. **Policy artifacts and origin:** intended exact HTTPS origin; independently
   reviewed bytes for the three canonical documents and an approved manifest
   binding their versions, titles, URLs and SHA-256 digests. Main separately
   captures the actual canonical artifacts and verifies their publication/capture
   provenance and byte parity. Renaming draft or reviewed files is insufficient.
3. **Campaign render:** explicit actual subject, heading and message, reviewed
   through the existing `campaignDraft` / `renderRewardsPromotion` /
   `rewardsPromotionReviewDigest` path. Bind exact subject/text/HTML, sender,
   Reply-To, logo, visible unsubscribe placeholder and native one-click headers.
   Separately verify the actual production render against the reviewed digest;
   the checker cannot authenticate an operator-supplied render's origin.
4. **Four separate retention/erasure decisions:** recipient, consent receipt,
   suppression and delivery log each need their own `scheduleRef`, trigger,
   `durationDays`, `purposeEndReviewRef`, `erasureRef` and `exceptionsRef`. There
   is no default period. A `purpose-ended` rule requires null days and an actual
   continuing-purpose review reference. Rent-evidence retention and unsubscribe
   token lifetime do not supply these schedules.
5. **Suppliers and provider acceptance:** actual Google Cloud and Resend
   arrangement, processing-scope and transfer-review evidence, with the three
   corresponding opaque references for each. Main verifies current provider,
   approved sender and intended processing acceptance independently. Existing
   supplier configuration or a historical domain-verification record is not
   acceptance of this campaign or authority to send it.
6. **Asset rights:** permission/licence evidence for the exact logo bytes above,
   promotional-email-only scope and attribution review. Additional imagery
   requires its own reviewed extension; generic permission is not a receipt.
7. **Audience and volume:** an actual reviewed audience/volume decision and its
   `audienceReviewRef`. This packet chooses no audience, recipients, consent,
   retention period, funding or commercial amount.
8. **Current revocation authority:** independently authenticated current opaque
   head/version and snapshot digest, actual `checkedAt`, exclusive `validUntil`
   and unique revoked decision hashes. Main authenticates freshness before each
   send. Missing authority, stale snapshots or a revoked decision remain refused.

The local evidence directory then contains the fixed seven JSON files and the
six separately named reviewed/actual page artifacts specified by the contract.
Main supplies independently checked manifest, decision and revocation SHA-256
pins plus the current revocation version. Local parity is a byte/assertion
comparison, not proof that those pins came from the owner or latest authority.

## Local verification and remaining release gates

Fresh verification: **201 Node tests and 4 production-template integration tests
passed**, with zero failures/skips; checker/test syntax, scoped ESLint and
`git diff --check` passed. Tests are offline and synthetic; they do not approve
real policy, retention, supplier, asset or audience inputs. Existing dependencies
were reused; mutable test caches remain in the dedicated worktree. No Next.js
application code changed, so no framework build or broader platform audit was run.

```sh
/opt/homebrew/opt/node@22/bin/node --test scripts/gcp/__tests__/campaign-policy-approval.test.mjs scripts/gcp/__tests__/policy-release-preflight.test.mjs scripts/gcp/__tests__/policy-owner-review-bundle.test.mjs
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/campaign-policy-approval-template.test.ts
/opt/homebrew/opt/node@22/bin/node --check scripts/gcp/campaign-policy-approval.mjs
/opt/homebrew/opt/node@22/bin/node --check scripts/gcp/__tests__/campaign-policy-approval.test.mjs
/opt/homebrew/opt/node@22/bin/node node_modules/eslint/bin/eslint.js --max-warnings 0 scripts/gcp/campaign-policy-approval.mjs scripts/gcp/__tests__/campaign-policy-approval.test.mjs tests/unit/campaign-policy-approval-template.test.ts
git diff --check
```

The pending CLI reports `OWNER_DECISIONS_PENDING`, `POLICIES_REQUIRE_REVIEW`,
`OWNER_AUTHORITY_NOT_AUTHENTICATED` and `NOT_A_SEND_PERMIT`, with exit 1. Actual
independent approval/revocation authority, supplier/provider acceptance, approved
artifacts and publication provenance remain missing. Main also retains the
separate hosted consent/suppression/outbox, exact-member binding, current
SuperAdmin/explicit-send, reviewed configuration and rollback acceptance gates
listed in the contract. A prior matching report is never a cached send grant.

No hosted operation, push, merge, deployment, traffic change, email queue/send,
financial write or policy-gate change occurred. Existing financial gates and
unknown outcomes, Careers, Property/Move-In, Events, banking and unrelated
authority are preserved. This packet supplies no runtime configuration or
activation authority.
