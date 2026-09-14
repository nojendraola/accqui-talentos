# Accqui team handoff

Last updated: 12 September 2026

This file is the durable starting point for developers and coding agents on any computer. GitHub synchronises code; these checked-in documents synchronise context. A chat transcript is useful history, but it is not the source of truth for architecture, ownership or release state.

## Repositories

| Product | Repository | Purpose |
| --- | --- | --- |
| Website and web portals | `nojendraola/accqui-talentos` | `accqui.com`, Supabase web identity, renter web experience, partner portal and admin |
| Mobile and Rewards service | `nojendraola/accqui-mobile` | Expo iOS/Android app and governed Rewards API backed by Cloud SQL |

The web Rewards work is on `feat/rewards-web-v1`, commit `a811c6a`, with draft PR #23. Its Netlify deploy preview is `https://deploy-preview-23--accqui.netlify.app`. Production is unchanged.

## Current state

- Events ticketing v1: the **Figma design was explicitly approved on 14 September
  2026**. Design metadata records the approval in
  `docs/design/events-ticketing-v1-figma.json`. Approval is visual only — it does not
  authorize deployment, migration, live payments, production financial writes or a
  merge, and the O1/O2/O3 offline operating policies remain unconfirmed.
  Read [Events architecture](architecture/events-ticketing-v1.md) before implementation.
  Figma: https://www.figma.com/design/Kyyi4Cv7gAQWO12UHozJEI .
  First application increment done: `src/lib/events/pricing.ts`, the pure money/points
  core, with 103 unit tests. No I/O, no schema, no routes, no UI, no integrations.
  Verified on branch `claude/events-ticketing-v1-pricing` from Events `19f68ce` in an
  isolated worktree: lint, `tsc --noEmit`, unit tests and production build all pass.
  [Design review and verification record](EVENTS_TICKETING_DESIGN_REVIEW.md)
  carries prototype entry points, limitations and the remaining approval decisions.

- **Two Events blockers were verified against `accqui-mobile` on 14 September 2026,
  across every branch and pull request, not just `main`:**
  (a) No order-scoped Rewards points hold/release/redeem/reverse contract exists
  anywhere. The only reservation primitive is offer-and-voucher-scoped
  (`POST /v1/redemptions`, `reserveLocalOffer`), which Events cannot reuse. A new
  order-scoped API owned by `accqui-mobile` is required before Events inventory and
  orders can start.
  (b) Dual-provider identity DOES exist, but unmerged: `accqui-mobile`
  `ola/supabase-rewards-identity` (`b9db817`, PR #1) adds a Supabase verifier,
  issuer-routed provider selection and `supabase:<uuid>` subject namespacing.
  `accqui-mobile` `main` (`881c00b`) still accepts Identity Platform tokens only.
  Events must consume that bridge, not build a second one.

- Responsive renter, public partner, partner portal and Rewards admin interfaces are implemented.
- Netlify preview, CI build, lint, type checks, 899 unit tests and 114 Playwright tests passed for PR #23.
- Financial actions remain disabled until staging identity, API and reconciliation checks pass.
- `supabase/migrations/0040_rewards_partner_access.sql` is written but not applied.
- The website uses Supabase Auth; the first mobile Rewards API uses Firebase identity. The identity bridge is the next critical integration boundary.
- Cloud SQL remains authoritative for points, offers, journeys, rent awards, redemptions and settlement.

## Start-of-task checklist

1. Read `AGENTS.md`, `CLAUDE.md`, this file, `docs/DECISIONS.md` and `docs/WORKSTREAMS.md`.
2. Read the architecture document for the area being changed.
3. Run `git fetch --all --prune` and `git status --short --branch`.
4. Confirm the assigned workstream and its owner; do not start an overlapping implementation.
5. Create a dedicated branch from the workstream's stated base.
6. Record any assumption that changes product economics, authorization or data ownership before coding.

## Branch policy

- Until PR #23 is merged, Rewards follow-up branches start from `origin/feat/rewards-web-v1` and target that branch.
- After PR #23 is merged, new branches start from and target `origin/main`.
- Use `ola/<feature>` or `dev/<developer>/<feature>` branch names.
- Never let two people push to the same feature branch.
- Use a pull request for every merge. Resolve cross-workstream conflicts in an integration branch, not directly on `main`.

## Finish-of-task checklist

1. Update the relevant architecture and decision documents.
2. Run lint, application and test type checks, unit tests and relevant Playwright coverage.
3. Review `git diff --check` and confirm no secrets or local generated files are staged.
4. Commit with a focused message and push the feature branch.
5. Open or update the pull request with scope, safety boundaries, migrations, verification and rollback notes.
6. Update `docs/WORKSTREAMS.md` with the branch, PR and next dependency.

## Security and release rules

- Never share `.env` files, service-role credentials, signing keys or service-account keys through Git or chat.
- Database migrations are applied to staging first and are never applied merely because the SQL file exists.
- No agent or client decides points balances, reward eligibility or settlement.
- Production deployments, financial-write enablement and irreversible migrations require explicit approval.
