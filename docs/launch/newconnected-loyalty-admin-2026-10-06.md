# Connected SuperAdmin loyalty UI · 6 October 2026

Assigned web worktree: `accqui-connected-loyalty-admin-20261006`, branch
`ola/connected-loyalty-admin-v1`, base `dbc0692c46c09223c640ba77ea321395eeb03f0a`.
Only the four assigned new runtime files, five new focused test files and this
handoff are owned. No shared configuration, navigation, proxy, API, merchant
library, member/business page, policy, package or lockfile changes.

## Exact ready integration contract

Route: `/admin/rewards/loyalty` (force-dynamic, robots no-index/no-follow).
It uses the existing parent `AdminLayout` / `RewardsAdminShell`, current `rw-*`
styles and official `Logo`. This base has no `WorkspaceFrame` export; no second
shell was invented. Parent owns navigation/icon/breadcrumb registration and
shared deployment configuration. No browser-to-API proxy or new credential path.

All these values must match exactly; absent/malformed values deny:

- `REWARDS_MERCHANT_LOYALTY_ENABLED=true`
- existing `REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED=true`
- `REWARDS_PRIVATE_API_TRANSPORT_ENABLED=true`
- `ACCQUI_BROWSER_IDENTITY_MODE=identity-platform`
- `ACCQUI_PRODUCT_SURFACE=rewards`
- `NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE=rewards`

Reuse reviewed `REWARDS_API_BASE_URL`, private audience/allowed origins and ADC
configuration through existing `rewardsApiFetch`. No secrets are returned in
page props or action states. Every GET and POST separately resolves
`currentBrowserIdentity`, requires Identity Platform assurance, checks
`requireRewardsSuperAdmin` and exact matching UID, then reads the current
revocation-checked server session via `rewardsApiBearerCredential`. IAM stays in
the shared private transport. Mutations also require same-Origin/Host/protocol
and refuse cross-site provenance, in addition to Next's action CSRF protection.

No API contract changes:

| Operation | Exact request | Success |
| --- | --- | --- |
| GET `/v1/web/admin/ops/loyalty` | No query/body | 200 `{items: PolicyView[]}` (max 100) |
| POST `/v1/web/admin/ops/loyalty/reviews` | `{programId,version,termsDigest,validUntil}` | 200 `{item: PolicyView}` |
| POST `/v1/web/admin/ops/loyalty/publish` | `{programId,version,termsDigest}` | 200 `{item: PolicyView}` |
| POST `/v1/web/admin/ops/loyalty/revoke` | `{programId,version,termsDigest}` | 200 `{item: PolicyView}` |

`PolicyView` is exactly `{program,termsDigest,merchantReview,superAdminReview,published}`.
Merchant review is mandatory; SuperAdmin review is a record or null. Each review
is exactly `{id,reviewedAt,validUntil}` with canonical UTC dates. The full strict
program schema and bounds are exported in `src/lib/rewards/admin-loyalty.ts` and
match the existing API policy validator, including both offer IDs, offer terms
digest, commercial values, dates and all five literal source rules. The program
digest is validated with the API's recursive sorted-key SHA256 canonicalization.
Extra fields, duplicate program versions, noncanonical dates/digests and malformed
publication envelopes deny; responses are bounded to 1 MiB and a total operation
budget of 10 seconds, redirects denied, private/no-store, no automatic retry.

`loyaltyAdminAction(pin, previous, FormData)` takes browser display pins only:
`{partnerId,programId,version,termsDigest,merchantReviewId,superAdminReviewId,published}`.
It does not trust them as authority. A fresh authenticated GET must resolve the
exact program/business/version/digest/review/publication pin; then a separately
fresh-authorized POST sends only the original API fields. A mismatched business,
program/version/offer/program digest, merchant review, admin review or publication
acknowledgement is an unknown outcome after write dispatch, never success.
Review ack additionally needs a new durable review ID and exactly chosen expiry.
Preflight is not a transaction lock: the API remains responsible for current
locked SQL authority. Concurrent review drift after GET is detected in the ack;
the UI does not claim the raced write was rolled back.

Review expiry is a required blank `datetime-local` explicitly labelled UTC. The
server converts the exact minute input into canonical UTC and validates a future
expiry. No default terms, points, cap, budget, review window or identity/risk
evidence is invented. Every operation needs explicit confirmation. Published
versions cannot edit their review in the UI. Publish is disabled without both
in-window recorded reviews and an enabled in-window program; SQL lifecycle/role
and offer checks remain server-owned. Revoke preserves vouchers/history.

Actions return only `{status,message,reloadRequired,operation?}`. Success awaits
the checked durable response before `revalidatePath('/admin/rewards/loyalty')`.
Failed refresh preserves a confirmed commit and requires reload. Unknown writes
or conflicts lock controls until a full GET reload; no optimistic publication,
silent retry or unchanged-state claim. The current receipt is retained across
RSC props refresh. Confirmed revoke shows `Revocation confirmed` and disables
re-review/republish for that receipt. After a new GET, `published=false` alone is
labelled `Not published`, with revocation history explicitly unavailable; no
history is guessed. Review dates describe observed windows, not live role approval.

## Focused proof and limits

- 96 new boundary checks passed: 64 transport, 20 action, 12 SSR UI checks.
  Synthetic auth/HTTP only; exact grants, UID matching, gate revocation,
  cross-business/version/review/digest drift, origin, byte/deadline bounds,
  independent invoker/session headers, durable ack, no retry, truthful states.
- 11 new offline Chromium checks passed: actual new page/component/actions,
  existing shell, local Tailwind/workspace styles and official artwork; 320,
  390, 768 and 1280px overflow and axe checks; required UTC review/confirmation,
  pending disables, commit/revalidation, unknown locks, confirmed publish/revoke,
  disabled/forbidden/unavailable/empty states. All requests intercepted, no
  service workers, cookies/storage writes or live credentials. Bundles/CSS remain
  in memory. The sandbox launch initially denied macOS Mach IPC; the same scoped
  cached-Chromium run passed with permission for local process IPC. No cloud calls.
- Whole-web TypeScript and scoped ESLint pass. Exact Next 16.3.8 installed
  component, form, action, headers and revalidation docs were read before edits.
- No untouched large suites, Next production build, live SQL/auth, cloud/device
  acceptance, migration, deployment, push or PR. Prior API SQL/HTTP receipts stay
  distinct; this web proof does not replace them.

## Remaining true checkpoints (parent-owned)

Parent reports accepted member/business web `69882b2` and actual API mounts
`8c1cf91`, with current roles, exact gate and renter-Club capability, and is adding
the gated shared navigation. These are parent receipts, not rerun in this isolated
web base. Integrate this bounded commit without touching member/business pages.
Preserve default-off configuration and confirm schema/grants, reviewed
policy/offer/source authority and current authenticated tenant source before
enabling. Hosted Identity Platform +
private Cloud Run transport + Next Server Action wire and actual-device acceptance
remain unperformed, requiring separately authorised evidence. No economics,
verified-rent gate, points ledger, rent/referral/campaign behaviour changed.

## Exclusive files

1. `src/app/admin/rewards/loyalty/page.tsx`
2. `src/app/admin/rewards/loyalty/actions.ts`
3. `src/lib/rewards/admin-loyalty.ts`
4. `src/components/rewards/AdminLoyaltyWorkspace.tsx`
5. `tests/rewards-boundary/newconnected-loyalty-admin-test-data.ts`
6. `tests/rewards-boundary/newconnected-loyalty-admin-transport.test.ts`
7. `tests/rewards-boundary/newconnected-loyalty-admin-actions.test.ts`
8. `tests/rewards-boundary/newconnected-loyalty-admin-ui.test.ts`
9. `tests/rewards-boundary/newconnected-loyalty-admin-browser.test.ts`
10. `docs/launch/newconnected-loyalty-admin-2026-10-06.md`

Temporary `node_modules` link is removed before commit; its approved cache target
is preserved. Chromium contexts/processes close after tests; no database or files
of synthetic customer evidence were created.
