import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

export const WEB_BASE = 'e953744471912e82d752a4b973fe0470f152eb24';
export const BACKEND_BASE = 'b07a833a81e1e2cae1cbd20b04909fd14d093755';
const pins = {
  '041_wallet_replay_cursor.sql': '6cef0fe14ba9e71dc7bf265cd2157781183550aaedd23d590cbe9b3c50d27371',
  '042_rent_challenge_evidence_access.sql': '7b2877ac257895e2798a60e2d0d61c4588bfad023dbf31431639917ff8c503c9',
  '043_sponsored_prepaid_rent.sql': 'f307c4fed96a08dd5175614e6c64ba4bc92a50821f37e68dc259067aeae1e4f5',
  '044_merchant_loyalty.sql': '0c1dd1f8b11025e0934f44a7362c4b97d8d744124636249508812ee8fe331a1b',
  '046_prepaid_receipt_use_guard.sql': 'b68847445b0b98aa2205a1b936e2bc932a183cbea45435b05ce749d77460429f',
  '047_merchant_loyalty_protected_offers.sql': '26c2ebca2d31bf33d85ac08907722b6e7753091902cbdfa04f02afae0c6f70d6',
  '048_referral_current_authority.sql': '7a536a8446a49e635915f1fee71f4ade4872b29fa3742d34efdc16086c93d7d3',
  '049_prepaid_ledger_provenance.sql': '50191b78bcec47c8d75d4665ddb8c1c4076f1ee78111415bfc43506afcd5ded0',
  '050_merchant_loyalty_authority.sql': 'f877c2bc545d35540f7f493542559aeadf0343c636a304d0b27cb91720a451c0',
  '051_evidence_database_fence.sql': '57dfa3245aad9d6951e4845398d154cd0a65ff5af4273a0d137681e2762da5e0',
};
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], {
  encoding: 'utf8', timeout: 5000, env: { PATH: '/usr/bin:/bin', GIT_OPTIONAL_LOCKS: '0' },
}).trim();
function source(root, path) {
  return existsSync(join(root, path)) ? { path, sha256: digest(join(root, path)) } : { path, missing: true };
}
function migrations(root, path) {
  const files = readdirSync(join(root, path)).filter(name => /^\d+_.+\.sql$/.test(name)).sort();
  const seen = new Set();
  return files.map(name => {
    const number = Number(name.split('_')[0]);
    assert.ok(!seen.has(number), `Duplicate migration number in ${path}: ${number}`);
    seen.add(number);
    return { number, ...source(root, `${path}/${name}`), appliedHere: false };
  });
}

/** Bytes/order inventory only: never connects to PostgreSQL or applies SQL. */
export function inventory(webPath, backendPath) {
  const web = realpathSync(webPath), backend = realpathSync(backendPath);
  git(web, 'merge-base', '--is-ancestor', WEB_BASE, 'HEAD');
  git(backend, 'merge-base', '--is-ancestor', BACKEND_BASE, 'HEAD');
  const rewards = migrations(backend, 'backend/db/migrations');
  for (const [name, pin] of Object.entries(pins)) {
    assert.equal(digest(join(backend, 'backend/db/migrations', name)), pin, `Reviewed migration candidate bytes changed: ${name}`);
  }
  const messaging = migrations(web, 'infra/gcp/sql/messaging');
  assert.equal(digest(join(web, 'infra/gcp/sql/messaging/005_return_reminder_claims.sql')),
    'c5b8baee7281aed4eca843950cb411e59c304c462ab3e7775faba31787813ec4', 'Messaging 005 changed');
  assert.equal(digest(join(web, 'infra/gcp/sql/messaging/007_return_reminder_authority.sql')),
    '117a2ee015b3cb676801c3fdd4103b446b92eba6c680e7acb9b896ecbcfd84ac',
    'Proposed messaging 007 durable-pending candidate bytes changed; hosted application remains separately gated');
  const api = readFileSync(join(backend, 'backend/src/api.ts'), 'utf8');
  const evidenceMount = api.indexOf("app.use('/v1/web/admin/ops/rent-challenges/evidence'");
  const existingChallengeMount = api.indexOf("app.use('/v1/web/admin/ops/rent-challenges',");
  if (evidenceMount >= 0) assert.ok(existingChallengeMount > evidenceMount, 'Evidence delivery mount is shadowed by the terminal challenge router');
  const composition = readFileSync(join(backend, 'backend/src/runtime/composition.ts'), 'utf8');
  const start = composition.indexOf('export async function composeRuntime');
  const guard = composition.indexOf('composeRewardsExecutionPorts(config.rewardsExtensions)', start);
  assert.ok(guard > start && guard < composition.indexOf('new PostgresDatabase', start), 'Startup guard must precede database acquisition');
  const presentNumbers = new Set(rewards.map(row => row.number));
  const reservedThrough = Math.max(47, ...presentNumbers);
  assert.ok(reservedThrough <= 999, 'Migration sequence exceeds this bounded inventory');
  const missingNumbers = Array.from({ length: reservedThrough }, (_, i) => i + 1).filter(number => !presentNumbers.has(number));
  return {
    evidenceClass: 'local-source-inventory-only', releasePermitted: false,
    web: { head: git(web, 'rev-parse', 'HEAD'), base: WEB_BASE, dirty: Boolean(git(web, 'status', '--porcelain')) },
    backend: { head: git(backend, 'rev-parse', 'HEAD'), base: BACKEND_BASE, acceptedMainGivenByParent: BACKEND_BASE,
      baseStatus: 'Accepted main includes Wallet PR54/55; locally merged without activation',
      dirty: Boolean(git(backend, 'status', '--porcelain')), releaseAncestryResolved: true },
    evidenceMount: { present: evidenceMount >= 0,
      beforeTerminalChallengeRouter: evidenceMount >= 0 && existingChallengeMount > evidenceMount,
      proof: 'source placement only; parent owns rx-evidence-router.test.ts' },
    startupGuardBeforeDatabase: true,
    sources: {
      backend: ['backend/src/api.ts', 'backend/src/runtime/composition.ts', 'backend/src/runtime/rewards-extension-config.ts',
        'backend/src/cases/rent-challenge-evidence-router.ts', 'backend/src/club/renter-club-repository.ts',
        'backend/src/rent-challenges/evidence-read-gcs-transport.ts', 'backend/src/rent-challenges/evidence-read-http.ts',
        'backend/src/loyalty/merchant-loyalty-club-binding.ts', 'backend/src/loyalty/merchant-loyalty-repository.ts',
        'backend/src/loyalty/merchant-loyalty-offer.ts', 'backend/src/redemptions/redemption-repository.ts',
        'backend/src/catalogue/catalogue-repository.ts', 'backend/src/rent/manual-evidence.ts',
        'backend/src/rent/prepaid-allocation-persistence.ts',
        'backend/src/referrals/referral-execution-factory.ts', 'backend/src/referrals/referral-runtime-readiness.ts'].map(path => source(backend, path)),
      web: ['src/app/partners/portal/layout.tsx', 'src/lib/rewards/partner-reports.ts',
        'src/app/partners/portal/reports/performance/page.tsx',
        'src/app/partners/portal/reports/performance/download/route.ts',
        'src/app/api/internal/outbox-dispatch/route.ts', 'src/lib/email/resend.ts',
        'src/lib/messaging/rewards-return-reminders.ts', 'src/lib/messaging/marketing-dispatch.ts',
        'src/lib/messaging/rewards-return-reminders-dispatch-authority.ts',
        'src/lib/messaging/rewards-return-reminders-scheduled.ts'].map(path => source(web, path)),
    },
    connectedSources: {
      backend: ['backend/src/referrals/connected-referral-authority.ts', 'backend/src/rent/prepaid-monthly-awards.ts',
        'backend/src/loyalty/merchant-loyalty-service.ts', 'backend/src/cases/merchant-loyalty-router.ts',
        'backend/src/consent/return-reminder-source.ts', 'backend/src/rent-challenges/evidence-database-coordination.ts'].map(path => source(backend, path)),
      web: ['src/app/app/loyalty/page.tsx', 'src/app/partners/portal/loyalty/page.tsx',
        'src/app/admin/rewards/loyalty/page.tsx', 'src/lib/rewards/merchant-loyalty-transport.ts',
        'src/lib/messaging/rewards-return-reminders-authority-current.ts',
        'src/lib/messaging/rewards-return-reminders-source-current.ts',
        'src/app/api/internal/rewards-return-reminders/route.ts'].map(path => source(web, path)),
      proof: 'Source presence/checksum only, not composed provider, approval or hosted execution proof',
    },
    referralLiveProviderReadiness: 'unverified; durable SQL register implemented, genuine approval/person-risk publications and reviewed runtime opt-in absent',
    migrations: { reserved041: { present: presentNumbers.has(41),
      releaseSequenceStatus: 'accepted-main source pinned; hosted application and Wallet activation remain unverified',
      action: 'No hosted batch or activation is authorized by this source inventory' },
      reserved045: { present: presentNumbers.has(45),
        releaseSequenceStatus: 'blocked; evidence worker produced no genuine writer-coordination barrier migration',
        action: 'No placeholder; preserve prepaid 046 and loyalty 047 reservations' },
      sequenceThroughReservation: { through: reservedThrough, missingNumbers,
        intentionalUnresolvedGaps: [45].filter(number => !presentNumbers.has(number)),
        workerReservations: [46, 47, 48, 49, 50, 51].map(number => ({ number, present: presentNumbers.has(number) })),
        deploymentPermitted: false },
      rewardsBaseline001Through041: { count: rewards.filter(row => row.number <= 41).length,
      inventorySha256: createHash('sha256').update(JSON.stringify(rewards.filter(row => row.number <= 41))).digest('hex') },
      rewardsProposed: rewards.filter(row => row.number > 41), messaging,
      proof: 'Number/checksum coexistence inventory; no SQL/ACL/RLS/restore proof',
      priorReceipt: { backendSource: 'e19977402b718a82773c8fe68a038330df0665f1', actualDisposablePG17Checks: 4,
        repeatedHere: false, doesNotCoverNewMigrations: true } },
    openReleaseGates: [
      'Wallet accepted-main source is integrated; hosted registry/grants, trusted bootstrap, issuer/device/recovery acceptance remain separate',
      'Resolve absent 045 with genuine reviewed evidence writer coordination; preserve 046/047 and never add placeholders',
      'Freeze/review final integrated commits and immutable migration/checksum/grant plans',
      'Retain the exact combined disposable-PostgreSQL receipt; accept hosted schema/grants separately',
      'Review exact hosted resources/operator authority, backup/restore and bounded grant cleanup',
      'Evidence: genuine lifecycle/revocation barrier, retention/erasure, real composition and hosted identity; reuse completed transports',
      'Club: connected current SQL authority/private APIs/modern UI are source-ready; genuine merchant/admin reviews, protected funded offers and hosted acceptance remain',
      'Rent: existing-funded-ledger allocation adapter is source-ready; actual current identity barrier, authority publication, authenticated scheduler and retention finality remain',
      'Referrals: durable SQL authority and guarded caller are source-ready; genuine person/risk/provider records, reviewed manifest/retention/commercial funding and hosted opt-in remain',
      'Reports: real session/private ingress, two-business isolation/revocation, native POST export and rollback',
      'Reminders: connected source/audience/dispatch source exists; durable retry review, genuine approved publications, scheduler and hosted consent/suppression acceptance remain',
      'Review policies/templates/suppliers, campaign windows/contact caps, receipt/claim retention and uncertainty reconciliation',
      'Separately authorized hosted acceptance, immutable release artifacts, rollback and controlled activation',
    ],
  };
}
