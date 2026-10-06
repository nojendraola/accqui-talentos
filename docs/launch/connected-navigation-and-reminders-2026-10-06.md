# Shared Rewards connections — local candidate

Member and business loyalty destinations reuse their existing modern shells.
The four mobile primary destinations remain unchanged. Sidebar/search and
Super Admin loyalty controls use the same exact server-only
`REWARDS_MERCHANT_LOYALTY_ENABLED` gate and remain hidden by default. Navigation
is not operational authority; current identity, active assignments/reviews,
commercial terms, protected rewards and API capabilities remain independently
enforced. Careers navigation and the combined main-site navigation are unchanged.

The exact `/api/internal/rewards-return-reminders` controller belongs only to
the dedicated Rewards surface. Main and Careers refuse it without redirect;
child/other internal paths are not allowlisted. Existing authenticated scheduler
and maintenance guards remain intact. The private service transport now allows
the exact `/internal/marketing/return-reminder-source` path with its existing
signed Google service account and canonical audience, never browser credentials.

Actual promotional dispatch constructs its current source/approval authority
lazily per dispatch attempt, avoiding an import cycle and repeating the existing
consent, unsubscribe and suppression checks. Essential mail is independent.
These connections do not approve a campaign or send a message. `business_return`
remains unavailable without genuine confirmed source lineage. The independent
cursor/retry review found a delivery-loss issue; the separate retry correction
and its database receipt must be integrated before hosted acceptance.

Local receipts: 46 member/business navigation checks, 71 workspace navigation
checks, and nine product-route checks passed. Counts overlap older receipts and
are not cumulative. Whole-web TypeScript passed before the last admin-navigation
addition; final integrated typecheck remains required. The real service-account
transport is tested with synthetic credentials/fetch only, not live IAM or mail.
All local receipt classes remain separate from device/hosted/production proof.

Production, hosted migrations, funding, approval records, real sends, issuer
credentials and real accounts were not changed.
