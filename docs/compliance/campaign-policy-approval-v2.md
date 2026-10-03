# Rewards campaign local owner-review integration

This is preparation for an actual owner decision, not legal certification, approval,
publication, activation or permission to send. It builds on accepted web `8694230`
and API `4fd442d`; it does not rebuild either baseline. Main retains publication,
source review-flag and runtime configuration ownership. The checked-in
`REWARDS_POLICIES_REQUIRE_REVIEW` remains **true**; sending remains default-off.

The machine-readable release/input contract is
[`campaign-policy-approval-v2.contract.json`](campaign-policy-approval-v2.contract.json).
It is a description, not an approved release manifest or authority credential.

## Pending decision packet

Run locally using Node 22:

```sh
/opt/homebrew/opt/node@22/bin/node scripts/gcp/campaign-policy-approval.mjs
```

No arguments prints a bounded JSON packet to stdout. It projects the existing
`policy-owner-review-bundle.mjs` three-purpose **DRAFT** proposals and current source
hashes, without copying unrelated product policy content into the packet. Known
platform facts are GCP Identity Platform, Cloud SQL, the existing Resend supplier,
the existing Rewards template/sender and official logo. Configured suppliers and
assets are not evidence of contracts, provider acceptance or rights. Every owner
decision starts `null`. No retention period, contract, transfer safeguard, asset
licence, commercial audience or approval is invented. Do not paste chat PII,
member identifiers, recipient email, credentials, legal contracts or licence
documents into CLI arguments or the packet. Use opaque internal review references;
Main checks the actual evidence separately.

## Explicit local evidence reconciliation

After actual review, an operator can supply independently pinned evidence:

```sh
/opt/homebrew/opt/node@22/bin/node scripts/gcp/campaign-policy-approval.mjs \
  --evidence-dir /absolute/nonhidden/local/review-directory \
  --manifest-sha256 <exact-original-manifest-SHA256> \
  --decision-sha256 <exact-owner-decision-SHA256> \
  --revocations-sha256 <exact-current-revocation-snapshot-SHA256> \
  --revocation-version <current-opaque-head-reference>
```

The placeholders above are NOT runnable approvals. Pins/current head must come
from separately checked owner evidence, not just be copied out of the input's
own assertions. No arguments, flags or environment variables activate anything.
All CLI outcomes exit **1**, including `LOCAL_EVIDENCE_MATCHES`, so generic release
automation cannot treat a successful byte comparison as an activation permit.

The fixed seven JSON files and exact fields are listed in the release contract.
New decision, revocation, page-index and template JSON must be exact compact
`JSON.stringify` UTF-8 without BOM or trailing newline. The existing manifest
parser still pins its original UTF-8 bytes with its existing rules. Unknown fields,
duplicate/escaped duplicate keys, invalid encoding, malformed references, missing
decisions, stale versions/source/asset bytes and invalid dates fail closed.

The decision must explicitly record:

- Owner review and authority evidence references, review date and exclusive expiry,
  current policy version, all listed source hashes, exact manifest/template hashes
  and the intended HTTPS origin.
- Separate recipient, consent-receipt, suppression and delivery-log retention and
  erasure decisions. Each has its own schedule, trigger, days, erasure and exception
  references. Days have **no default**. The `0..36500` range is an input arithmetic
  bound, not a suggested schedule. `purpose-ended` requires null days and an explicit
  continuing-purpose review reference; it never silently means indefinite storage.
  Rent-evidence retention and unsubscribe-token lifetime are not these schedules.
- Actual Google Cloud and Resend arrangement, processing-scope and transfer-review
  references. A reference proves only that an assertion was supplied, not that a
  contract exists, covers this processing or has been accepted by a supplier.
- Exact official-logo bytes, rights evidence, Rewards promotional-email-only scope
  and attribution review. Other campaign imagery is outside this contract and
  needs a separately reviewed extension; general founder permission is not a receipt.
- An audience/volume review reference. Commercial questions remain pending; this
  tool does not choose an audience, funding, price, award or retention policy.

The revocation snapshot separately binds a current version, `checkedAt`, exclusive
`validUntil` and a unique list of revoked **decision** hashes (at most 100). Missing,
unknown, future, pre-review or expired snapshots refuse. Revoked decisions refuse
even before their expiry. Main must authenticate the latest revocation head and
recheck freshness before each send; a self-authored snapshot or a previously
matching report cannot establish present owner authority.

## Canonical pages and production template

The canonical consent manifest is unchanged: exactly `terms_acceptance` → `/terms`,
`privacy_acknowledgement` → `/privacy`, `promotional_email` → `/legal/marketing`,
with the existing `{schemaVersion:1,status:"approved",documents}` schema. Existing
`policy-release-preflight.mjs` verifies each independently supplied reviewed and
actual page artifact against the same manifest, source version and title. The new
core also re-verifies the actual bytes; it accepts no “parity passed” boolean.

`campaign-reviewed-pages.json` and `campaign-actual-pages.json` use the existing
index schema. Each path must be its own local `campaign-{reviewed|actual}-{purpose}`
filename, replacing purpose underscores with hyphens, and ending `.html`, `.txt`
or `.bin`. Status `approved` remains an operator assertion, not authenticated
approval. Reviewed and actual artifacts are separately named; actual files must
be independent captures of the canonical page artifacts, **not** renamed copies
of reviewed files, draft JSON, TS source or a made-up serialization. The CLI cannot
authenticate their capture/publication provenance. Main must do that separately.
The existing draft-proposal digests are explicitly refused as approved page hashes.
Any actual page changes require new exact-byte review and fresh evidence.

Template artifacts use the existing production digest payload, in this key order:

```js
JSON.stringify({
  version: 1, purpose: "promotional_email",
  from: REWARDS_PROMOTIONAL_FROM, replyTo: REWARDS_PROMOTIONAL_REPLY_TO,
  headers: rewardsPromotionHeaders(`${origin}/unsubscribe?token=SIGNED_UNSUBSCRIBE_TOKEN`),
  ...renderRewardsPromotion(campaignDraft(draft), "{{SIGNED_UNSUBSCRIBE_URL}}", origin),
})
```

This is serialization of the existing renderer, not a new render implementation.
`campaign-reviewed-template.json` contains the reviewed payload; the separately
captured `campaign-actual-template.json` contains the current production render's
payload. Their SHA256 must equal the existing `rewardsPromotionReviewDigest` and
the owner decision's template pin. Subject, text, escaped HTML, purpose, approved
sender/reply address, official logo, visible unsubscribe placeholder and native
one-click headers are all bound. A focused test exercises the real renderer and
digest without sending. The CLI does not load the server runtime, generate member
capabilities or assert that an operator-supplied payload actually came from it.
Main must verify production render provenance and current source before release.

Local reads are limited to known checked-in source files and evidence files in
the explicit directory. No URLs, hidden paths, nested artifact paths, symlink
files/directories, FIFOs, arbitrary descriptor-controlled files, environment,
credentials or network are used. Reads are bounded and cached per invocation,
so one comparison never mixes reread manifest/artifact bytes. This is not a
sandbox against a malicious filesystem administrator; protect the evidence
directory from concurrent replacement and trust source code independently.
Reports contain fixed codes, booleans, canonical-purpose draft metadata, known
source paths and hashes, never supplied content, names, member data, arbitrary
error details or local evidence paths.

## Remaining acceptance gates — deliberately not satisfied here

`localEvidenceMatches` describes matching supplied evidence, not authenticated
owner authority. `ownerAuthorityVerified`, `legalCertification`, `launchReady`,
`sendPermitted` and `configurationChanged` are always false. Every report retains
the contract's runtime acceptance gates. No report is a browser job/capability or
config fragment; do not turn the report into a cached grant.

After actual owner/legal review, Main separately reconciles published canonical
pages and approved manifest with the API, decides whether to clear the source
review gate, supplies exact reviewed template/provider/sender configuration and
explicitly activates only authorized default-off gates. This worker does none of
those actions. Approval provenance, revocation authority, retention, supplier
processing/transfer arrangements, asset rights and commercial decisions remain
unverified until the actual owner supplies and Main checks them.

The existing campaign producer/admin/dispatcher continue to require fresh GCP
SuperAdmin session and explicit send confirmation, server-resolved exact member
UUID + UID + current verified/non-disabled email, fresh current manifest-bound
promotional consent, suppression before and after the awaited permission lookup
and on every retry, current reviewed template and no unreviewed override, signed
recipient-bound visible unsubscribe and native one-click headers. No legacy email
lookup, borrowed member cookie, client UID or trusted browser job is introduced.
Policy refusal remains terminal; a later renewed grant must not resurrect a refused
job. Queued ≠ sent ≠ delivered. Existing operations/outbox, permission transport,
suppression, unsubscribe crypto and essential account/ticket behavior are reused
unchanged. There is no hosted action, provider call, email, points award, shared
page/nav edit, production config change or activation in this contribution.

## Focused local receipt

Node 22 focused verification commands:

```sh
/opt/homebrew/opt/node@22/bin/node --test scripts/gcp/__tests__/campaign-policy-approval.test.mjs scripts/gcp/__tests__/policy-release-preflight.test.mjs scripts/gcp/__tests__/policy-owner-review-bundle.test.mjs
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/campaign-policy-approval-template.test.ts
/opt/homebrew/opt/node@22/bin/node --check scripts/gcp/campaign-policy-approval.mjs
/opt/homebrew/opt/node@22/bin/node --check scripts/gcp/__tests__/campaign-policy-approval.test.mjs
/opt/homebrew/opt/node@22/bin/node node_modules/eslint/bin/eslint.js --max-warnings 0 scripts/gcp/campaign-policy-approval.mjs scripts/gcp/__tests__/campaign-policy-approval.test.mjs tests/unit/campaign-policy-approval-template.test.ts
git diff --check
```

Receipt: **56 new Node tests + 144 existing offline policy-tool tests = 200 pass;
3 new real-template integration tests pass**. Syntax, targeted lint and whitespace
checks pass. No broad baseline test or build is repeated. Dependency package
links are read-only cache reuse; mutable test/config cache files stay inside this
exclusive worktree, not the shared dependency cache. Tests use only synthetic
owner assertions/retention/supplier/rights references; none approve actual policies.
