# Live catalogue and official voucher artwork — 7 October 2026

## Scope and authority

Founder requested the live GCP catalogue as the single source for public partner
pages and signed-in discovery, with Super Admin/business edits reflected in both.
Founder also reported a duplicated A on the emailed boarding passes.

This is local implementation and synthetic verification, **not a deployment or
attestation of current production data**. No migrations, imports, accounts,
points, funding, provider sends, resends, cloud writes, Git push or PR are
authorized by this receipt. Existing issued voucher codes and agreed terms are
preserved. Careers, Events payments, banking, Property AI and move-in are unchanged.

## Parallel ownership

- Web integration: `ola/catalogue-single-source-20261007`, base `c67b715`.
- Public modern pages: `ola/catalogue-public-pages-20261007`, same base.
  Source `a323f31eebcf68a1b3b1d6339cb890ee1f3d2b19` integrated as `7b9fea3`.
- Voucher artwork: `ola/voucher-official-brand-20261007`, same base, source
  commit `f7c2f14dff4b9d7280a04b6d05bba5e0fc73816e`, integrated as `fa74c79`.
- API identity: `ola/catalogue-source-key-api-20261007`, base `2f4f1e8`, source
  commits `85cb8569efb50117956305f61af57af3d107978a` and
  `86cbc44a86cf6b3cac8aeb709bfbf3812e06a4ee`. Optional OpenAPI contract and
  public no-store cache middleware are complete locally.

Parent projections, bounded reads, write-confirmed revalidation and browsing
refresh are integrated in `4fdbba4`. All three isolated workers finished and
were closed; do not dispatch duplicate implementations of their completed scope.

Keep this stacked on the prior navigation repair integration. Do not repeat its
completed workstreams. Refresh accepted-main ancestry before any release review.

## Catalogue contract

The existing public and member API routes already read the same Cloud SQL
catalogue repository. No new store, database, migration or endpoint is needed.
Publication continues to require an active, consumer-visible business and an
eligible visible venue; only active in-window published offers are returned.
Edits do not automatically publish a draft, bypass funding/eligibility, extend
offer dates or remove business suspension.

- Public lists, details, metadata, OG and sitemap use the public GCP API, not
  the static Leeds showcase. Member discovery uses the authenticated GCP API.
- Both readers follow bounded cursor pagination (50/page, at most 20 pages),
  reject ambiguity/truncation and use `no-store`.
- Server-derived optional `sourceKey` maps exactly 16 existing allowlisted
  intake references to reviewed artwork and legacy links. Display names never
  determine identity. Unknown references get no approved asset association.
- Current names, categories, descriptions, tags, venues, hours, published offer
  descriptions/terms/expiry/cost come from GCP, not source fixture defaults.
- Public DTOs strip contacts, funding fields and coordinates. Only published
  public data is exposed; API IAM and member authentication remain separate.
- Empty, not-found and unavailable stay distinct. Static records never restore
  a hidden business. A ledger outage can preserve a successful catalogue read
  while balances remain explicitly unavailable.
- Confirmed saves/publication/suspension revalidate both views. Denied, pending
  and unknown writes do not claim a published update.
- Active catalogue tabs refresh at 30-second intervals and on refocus, without
  writes; hidden tabs and active text editing are skipped. No polling is mounted
  on business/admin editors, rent submissions or payment forms.
- No invariant hard-codes a live count of 16: every published business returned
  by the authoritative API is shown, including future additions.

## Duplicate-A evidence and correction

The old `logo-lockup-ink-on-white.png` includes an A symbol followed by the
full word Accqui, making two initial As. The boarding-pass renderer selected
that asset at base `c67b715`. The supplied `accqui-logo.svg` instead contains
the official symbol followed by ccqui.

Voucher mail now uses an exact opaque 2× PNG raster of that supplied SVG, at
`/accqui-logo-email-on-white.png`; portal passes use `/accqui-logo.svg` directly.
The sample-render regression asserts all non-artwork voucher content is unchanged
and all 24 other mail templates render byte-for-byte identically.

Synthetic visual assets (outside Git):

`outputs/voucher-official-brand-20261007/output/pdf/email-390-light.png`

`outputs/voucher-official-brand-20261007/output/pdf/email-print.pdf`

Previously delivered email HTML/image caches are not rewritten. Check the live
`offer-vouchers` template override at release acceptance; an admin-saved HTML
override can supersede the corrected code default. Do not reset overrides or
resend customer vouchers without reviewed authorization.

## Verification and next dependency

Focused synthetic pagination, mutation, alias, hidden/outage, financial-outage,
refresh and branding checks are implemented. Full local verification results
and remaining hosted checks are recorded below after integration. PostgreSQL
best-practice guidance influenced the choice to reuse existing indexed keyset
queries and publication predicates instead of introducing another catalogue.

Release requires accepted-main review, coordinated optional API contract and
web deployment, hosted identity/isolation acceptance, published-count checks,
live-template override review and cache/rollback verification. No production
activation, real mail delivery or live-data parity has been proved by local tests.

## Integrated local verification

Node 22 was used with the existing shared dependency installation; no package
or lockfile change was needed. The integrated web source is `7b9fea3` plus the
focused regression adaptations recorded by this receipt's commit.

- `npm run test:unit`: **2,367 passed**, 150 files.
- `npm run test:rewards-boundary`: **2,287 passed**, 124 files. Includes full
  synthetic published-catalogue, mutation, pagination, alias, hidden/outage,
  refresh, recent-view write and official-artwork checks.
- Application TypeScript and e2e TypeScript: passed.
- `npm run build -- --webpack`: passed, including the dynamic catalogue,
  partner pages, OG handlers and sitemap.
- Actual built-Next Chromium smoke: **20 passed**, covering navigation,
  modern recovery, public catalogue mobile layout/accessibility and invalid
  partner identifiers. The cross-product alias is inspected without following
  its redirect into production; the canonical handler is exercised locally.
  The catalogue browser fixture checks publishable data synthetically, not
  current production record parity.
- `npm run lint`: zero errors, 19 warnings in unchanged files.
- Banned-lexicon trust gate and `git diff --check`: passed.
- Backend worker receipt at `86cbc44`: **30 targeted checks passed**, backend
  TypeScript and API/worker build passed. Three opt-in PostgreSQL suites were
  not run; this is not hosted SQL, IAM or tenant-isolation acceptance.

Initial stale tests expected synchronous pages and the static Leeds showcase.
They now await the async handlers and supply synthetic GCP-shaped records;
rendered whitespace is normalized when comparing exact published terms.
Disabled Club, verified-rent gating and existing-voucher assertions remain.

The sandbox initially denied Chromium's macOS Mach port and a local fixture
listener. The full boundary run was repeated successfully with the approved
local browser/localhost permissions, without disabling any test assertions.

Already delivered mail is not altered. No customer send/resend, account or
catalogue mutation, database migration, hosted acceptance, build upload,
Git push, PR or deployment was performed. The release must verify the new
PNG is reachable at its exact `https://accqui.com/` URL and inspect any live
voucher-template override before provider delivery is claimed.
