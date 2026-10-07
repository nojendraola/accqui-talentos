# Rewards mobile simplicity — 7 October 2026

Status: **superseded** by the founder's subsequent original-layout/logo-only
choice on 7 October 2026. Runtime and tests are restored to `bcc83df`; this
document and its test results describe a rejected local proposal, not the
current release candidate. Keep this receipt for recoverable design history.

Local-only continuation of catalogue integration `bcc83df`, on
`ola/rewards-mobile-simplicity-20261007`. The founder requested clean, simple
phone screens with less text. This is not deployment or live acceptance.

## Scope

- Public Rewards landing: concise introduction, two clear actions and three
  short steps. Complete eligibility and points policy stays in a labelled
  expandable section. Default-off release notices still appear when required.
- Catalogue cards: business, area, offer, exact points cost, published expiry
  and one primary partner-page action. Search still includes every business
  description, tag, address and exact offer term from the GCP projection.
- Partner pages: offers first; business information, full offer terms and
  opening hours in keyboard-accessible native disclosures. Published street
  addresses/directions remain visible. Missing facts remain unknown.
- Shared public Rewards navigation: compact phone header with visible sign-in
  and accessible menu. Rewards, Events, business, joining and help destinations
  retain product-aware mappings. No new authentication/provider behavior.
- Issued portal vouchers: official logo, business, benefit, original code,
  expiry and ready/used status. Terms are expandable. Used vouchers clearly
  remain records rather than instructions to reuse them.
- Voucher email: same official opaque PNG, smaller table-based mobile layout,
  readable hierarchy, one portal action and no confusing flight/class labels.
  All original conditions and terms stay visible in email; no unsupported
  scripted accordion. Subject/plain text and other 24 templates are unchanged.

## Preserved boundaries

No GCP/Supabase mutation, schema, funding, identity, authorisation, financial
operation, delivery provider or redemption change. Existing printed/emailed
voucher codes and original terms remain valid as issued. Verified rent remains
required for new redemptions; enabled standard offers cost zero points and
priced rewards keep their actual published costs. Rent rate/cap and all
default-off selectors are unchanged. Careers, Events, Property and native
applications are outside this presentation change.

## Validation

- 49 focused mocked-boundary/real-Chromium checks passed, including 320/390/430,
  tablet/desktop, light/dark, exact content, overflow, touch targets and native
  disclosure keyboard handling. Synthetic DTOs/assets are intercepted offline.
- Final tested source: `e6f377b` (presentation `6dcbd53`, followed by the
  scoped phone navigation correction). In the clean checkout:
  - 2,367 unit tests passed (150 files).
  - 2,292 Rewards boundary tests passed (124 files), including real Chromium
    synthetic rendering, original-code/terms and mail-boundary regressions.
  - Application TypeScript and test/e2e TypeScript passed.
  - `next build --webpack` passed with placeholder configuration and default-off
    authorities. Public catalogue/detail remain dynamic, not static snapshots.
  - 21 built-Next navigation/footer/public catalogue browser checks passed,
    including 320/390/430/768 mobile menu behavior, desktop destinations, no
    horizontal overflow and the public WCAG serious/critical smoke check.
  - ESLint: zero errors, 19 unchanged warnings. Trust lexicon and diff checks
    passed. No dependency changes.
- The first built-site phone-menu check correctly caught a later marketplace
  rule exposing the old horizontal navigation row. The Rewards-scoped
  breakpoint overrides it; the clean rebuild and all 21 browser checks passed.
- Actual build QA worktree:
  `/Users/ola/Documents/Codex/2026-09-04/you/work/accqui-rewards-mobile-qa-20261007`.
  This detached checkout has the exact tested source, not a second implementation.
- `tests/unit/rewards-discovery-partners.test 2.ts` is an unrelated untracked
  duplicate with five existing type errors. It is not edited, deleted, staged
  or hidden by a permanent compiler-config change. Build/type acceptance uses
  a separate clean checkout so user work remains intact.
- Preview directory:
  `/Users/ola/Documents/Codex/2026-09-04/you/outputs/rewards-mobile-simple-20261007`.
  Catalogue/partner/email/voucher images use synthetic fixtures, not live
  customer accounts or publication proof. Chromium rendering is not physical
  iOS/Android or Outlook/Gmail-client acceptance.
- `voucher-card-390.png` is the compact voucher preview;
  `partner-390-clean.png` and `email-390-light.png` show partner/email layouts.
  `landing-390-clean.png` and `landing-390-menu.png` show the actual Next build
  with local default-off configuration, not the live production flag state.

## Release boundary

No push, PR, deployment, mail send/resend or production state change. Before a
separately approved release, integrate accepted main, review any live HTML
template overrides, run hosted acceptance and promote an immutable candidate.
Do not silently overwrite issued terms or resend vouchers as part of release.
