#!/usr/bin/env node
/** Connected metadata receipt + non-executable rollout plan. Reuses API Wallet
 * preflight and extension rollout vocabulary. No deployment executor. Node22. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspectHosted, TARGETS, FLAGS } from './connected-rewards-acceptance-cloud.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(HERE, '../..');
const API_ROOT = resolve(WEB_ROOT, '../accqui-sx-api-integration-20261006');
const SHA = /^(?!0{40}$)[0-9a-f]{40}$/;
const HASH = /^(?!0{64}$)[0-9a-f]{64}$/;
const DIGEST = /^sha256:(?!0{64}$)[0-9a-f]{64}$/;
export const ACCEPTED = Object.freeze({
  api: 'b07a833a81e1e2cae1cbd20b04909fd14d093755',
  web: 'e953744471912e82d752a4b973fe0470f152eb24',
  apiBase: '41c65beec745d3eca29a4e78c219aa65994f0e2d',
  webBase: '4d732dd78f05bcea24738caff8c7eafbd95497fb',
});
export const WORKSTREAMS = Object.freeze(['evidence', 'referral', 'prepaid', 'loyalty', 'reports', 'reminders', 'parent']);
const REQUIRED_RECEIPTS = Object.freeze([
  'parentSourceInventory', 'combinedPostgres', 'migration045', 'hostedSchemaGrants',
  'recoverableRestore', 'sourceApproval', 'currentDurableApproval',
  'naturalPersonRisk', 'superAdminTermsBudgetDates', 'funding',
  'providerConnections', 'issuerCustody', 'ingressPrivacy', 'currentIdentityStaff',
  'retentionErasure', 'oldWriterQuiescence', 'externalEvidenceDrain', 'storageIdentity', 'physicalIphone', 'physicalAndroid',
  'disabledRollback', 'trafficActivationApproval',
]);
const valid = (value, pattern) => typeof value === 'string' && pattern.test(value);
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function sourceRefs(root) {
  const read = args => execFileSync('/usr/bin/git', args, { cwd: root, encoding: 'utf8',
    timeout: 3000, maxBuffer: 256 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim();
  try {
    const refs = {};
    for (const [label, ref] of [['head', 'HEAD'], ['localMain', 'refs/heads/main'], ['cachedRemoteMain', 'refs/remotes/origin/main']]) {
      const value = read(['rev-parse', '--verify', ref]);
      refs[label] = valid(value, SHA) ? value : null;
    }
    return { outcome: 'pass', ...refs, dirty: read(['status', '--porcelain', '--untracked-files=all']).length > 0,
      remoteFreshness: 'unverified-no-fetch' };
  } catch { return { outcome: 'unverified', code: 'source_refs_unavailable' }; }
}

export async function existingContracts(apiRoot = API_ROOT) {
  const wallet = await import(pathToFileURL(resolve(apiRoot, 'scripts/wallet/hosted-preflight.mjs')).href);
  const rollout = await import(pathToFileURL(resolve(apiRoot, 'backend/src/acceptance/rewards-extension-rollout-plan.ts')).href);
  return { wallet, rollout };
}

/** A receipt digest is a locator for independent evidence, never authenticated
 * approval. No input record/boolean can make any returned phase executable. */
export function buildPlan({ candidate = null, hosted = null, walletReport = null, contracts, sources = null } = {}) {
  const checks = [];
  const check = (id, outcome, code) => checks.push({ id, outcome, code });
  const keys = ['schemaVersion', 'apiSource', 'webSource', 'apiImage', 'webImage',
    'configurationSha256', 'migrationManifestSha256', 'workerCommits', 'receipts', 'trafficSteps'];
  const shape = exact(candidate, keys) && candidate.schemaVersion === 1
    && valid(candidate.apiSource, SHA) && valid(candidate.webSource, SHA)
    && valid(candidate.apiImage, DIGEST) && valid(candidate.webImage, DIGEST)
    && valid(candidate.configurationSha256, HASH) && valid(candidate.migrationManifestSha256, HASH)
    && exact(candidate.workerCommits, WORKSTREAMS) && exact(candidate.receipts, REQUIRED_RECEIPTS)
    && Array.isArray(candidate.trafficSteps) && candidate.trafficSteps.length > 0 && candidate.trafficSteps.length <= 8
    && candidate.trafficSteps.every((step, index) => Number.isInteger(step) && step > 0 && step <= 100
      && (!index || step > candidate.trafficSteps[index - 1])) && candidate.trafficSteps.at(-1) === 100;
  check('candidate_pin_syntax', shape ? 'pass' : candidate ? 'fail' : 'unverified',
    shape ? 'syntax_only_not_provenance' : 'complete_candidate_pins_required');
  for (const stream of WORKSTREAMS) check(`commit_${stream}`, 'unverified',
    shape && valid(candidate.workerCommits[stream], SHA)
      ? 'commit_pin_requires_parent_inventory_verification' : 'final_commit_missing');
  for (const receipt of REQUIRED_RECEIPTS) check(receipt, 'unverified',
    shape && valid(candidate.receipts[receipt], HASH) ? 'receipt_locator_requires_independent_verification' : 'independent_receipt_missing');
  check('cloud_authentication', hosted?.authentication?.outcome === 'pass' ? 'pass' : 'unverified',
    'fresh_read_only_observation_not_release_authority');
  const services = hosted?.services;
  const completeMetadata = Array.isArray(services) && services.length === TARGETS.length
    && TARGETS.every(target => services.some(service => service.project === target.project
      && service.service === target.service && service.outcome === 'pass'
      && service.value.revisions.length > 0 && service.value.revisions.every(row => valid(row.imageDigest, DIGEST))));
  check('serving_metadata', completeMetadata ? 'pass' : 'unverified', 'current_traffic_digest_observation_only');
  const preserve = ['REWARDS_FINANCIAL_WRITES_ENABLED', 'REWARDS_REDEMPTIONS_ENABLED'];
  const enabledNewGates = completeMetadata && services.some(service => service.value.revisions.some(row =>
    FLAGS.filter(flag => !preserve.includes(flag)).some(flag => row.flags[flag]?.enabled === true)));
  check('new_feature_gates_disabled', completeMetadata ? enabledNewGates ? 'fail' : 'pass' : 'unverified',
    'existing_financial_redemption_flags_preserved_separate_approval_required');
  check('wallet_evaluator_invoked', walletReport ? 'pass' : 'unverified',
    walletReport ? 'existing_evaluator_result_still_hosted_unverified' : 'wallet_evidence_not_supplied');
  const suppliedWalletMatches = shape && walletReport?.release?.apiSourceSha === candidate.apiSource
    && walletReport.release.webSourceSha === candidate.webSource
    && walletReport.release.apiImageDigest === candidate.apiImage
    && walletReport.release.webImageDigest === candidate.webImage
    && walletReport.release.configurationSha256 === candidate.configurationSha256;
  if (walletReport && !suppliedWalletMatches) check('wallet_candidate_parity', 'fail', 'wallet_pins_do_not_match_candidate');
  const requiredCapabilities = contracts?.rollout?.REQUIRED_STAGING_CAPABILITIES ?? [];
  const rolloutSupported = contracts?.rollout?.REWARDS_EXTENSION_CANDIDATE_MIGRATION_PINS?.at(-1)?.version ?? null;
  check('connected_migration_scope', 'unverified', 'existing_039_planner_does_not_cover_connected_045_plus');
  const pins = shape ? {
    apiSource: candidate.apiSource, webSource: candidate.webSource,
    apiImage: candidate.apiImage, webImage: candidate.webImage,
    configurationSha256: candidate.configurationSha256,
    migrationManifestSha256: candidate.migrationManifestSha256,
    workerCommits: Object.fromEntries(WORKSTREAMS.map(key => [key,
      valid(candidate.workerCommits[key], SHA) ? candidate.workerCommits[key] : null])),
  } : null;
  // Snapshot rollback is fresh observed traffic + digests, not latest-ready.
  // Unknown/failed observations remain absent, never fabricated positive pins.
  const rollback = (hosted?.services ?? []).filter(service => service.outcome === 'pass')
    .map(service => ({ project: service.project, service: service.service,
      traffic: service.value.traffic, revisions: service.value.revisions,
      acceptedOldImageCompatibility: 'unverified' }));
  const phase = (id, prerequisites, action, stop) => ({ id, executable: false, prerequisites, action, stop });
  return freeze({
    schemaVersion: 1, mode: 'controlled-rollout-plan-only', authority: 'none',
    releasePermitted: false, activationPermitted: false,
    evidenceFence051: { state: 'proposed-db-only', provesExternalQuiescence: false,
      readyEvidenceReadBarrier: false, clearsMissing045: false },
    acceptedSource: ACCEPTED, sourceRefs: sources, pins,
    proposedCandidateTags: shape ? { api: `connected-${candidate.apiSource.slice(0, 12)}`,
      web: `connected-${candidate.webSource.slice(0, 12)}`, normalTrafficPercent: 0 } : null,
    ownerProposedTrafficSteps: shape ? [...candidate.trafficSteps] : null,
    checks, blockers: checks.filter(row => row.outcome !== 'pass').map(row => row.id),
    reusedContracts: { walletGateNames: Object.keys(contracts?.wallet?.GATE_CONTRACT ?? {}),
      extensionPlannerMaximumMigration: rolloutSupported, requiredCapabilities,
      sharedStagingProcedure: 'infra/gcp/STAGING_DEPLOY.md',
      deployPreflight: 'scripts/verify-staging.sh; infra/gcp/deploy.sh (not executed)' },
    rollback: { observedBaseline: rollback, snapshotSha256: hash(rollback),
      trafficRestoration: 'restore the independently accepted exact traffic map and flags; stop new admissions first',
      dataRecovery: 'no down migration, history rewrite, reaward, resend or replay of uncertain work',
      continuity: 'retain original keys, one existing ledger and exclusive old/new writer quiescence' },
    phases: [
      phase('freeze', ['all final worker commits', 'parent exact inventory and combined PG receipt', 'genuine 045', 'independent source review'],
        'Freeze exact source/tree/config/manifest/grant pins and current traffic/digests; reconcile every old writer.', 'Any source, owner or serving revision drift.'),
      phase('build', ['separate build authority', 'green exact-source CI and container/Wallet gates'],
        'Use the existing shared-staging pipeline with deploy off and the dedicated builder; retain pushed immutable digests and Deploy skipped.', 'Skipped CI, mutable image, missing capability or unreviewed configuration.'),
      phase('schema', ['existing read-only registry receipt', 'full pending batch/operator/grant review', 'recoverable backup/restore approval'],
        'Owner reviews exact pending schemas including 041/045 and all other domain changes, original/Wallet grants and old-image compatibility.', 'No registry, filtered history, unknown migration, missing 045 or password/grant side effects not approved.'),
      phase('candidate', ['separate candidate deployment authority', 'approved exact origins/private ingress', 'accepted schema and full probe'],
        'Owner stages the immutable images at unique proposed tags with zero normal traffic and all new features off; preserve startup contract.', 'Never invoke broad deploy templates, weaken probes, make API public or change DNS.'),
      phase('zero_write_acceptance', ['existing isolated staging target', 'existing gates allow reads', 'current authorised member/business fixtures'],
        'Propose GET-only reads/HEAD refusals and existing POST-only report export after proving it creates no state. Do not call balance bootstrap, exchanges, awards, consent writes, provider sends or evidence-consuming POST.', 'Any hidden write, private ingress mismatch, unapproved fixture or enabled operation.'),
      phase('provider_device', ['independent current approval', 'real source/identity/risk', 'terms/budget/dates/funding', 'issuer/TLS/privacy', 'separate fixture/device authority'],
        'Perform the independently approved physical iPhone and Android matrix; retain cleanup and disabled rollback evidence.', 'No device, stale content, unknown provider outcome, missing physical proof or retained usable closed pass.'),
      phase('traffic', ['all independent receipts revalidated', 'exact owner-approved percentage schedule and stop windows', 'separate traffic/activation authority'],
        'Owner promotes only the same accepted digests through the explicit schedule, one independently approved feature at a time.', 'Any unknown/failed gate, drift, reconciliation discrepancy or loss of writer quiescence.'),
      phase('rollback', ['accepted observed baseline and compatibility', 'reviewed claim-bound quiescence'],
        'Owner stops new admissions, resolves or quarantines uncertain in-flight work, and restores exact accepted traffic/configuration without reversing schema.', 'Unknown old/new process output or missing encryption/provider continuity.'),
    ],
    economics: { verifiedRentRequired: true, pointsPerVerifiedGbp: 1, monthlyPointsCap: 1500,
      awardsPerMemberMonth: 1, lifetimePilotCap: 0, ledger: 'existing-only',
      referralAmountsCapsBudgetDates: 'SuperAdmin-choice-no-defaults',
      rentEvidenceRetention: '12-calendar-months-from-final-decision-with-individual-exceptions',
      reportsAndCustomerRedemptions: 'not-verified-sales' },
  });
}

export async function runCli(argv, { inspect = inspectHosted, load = existingContracts } = {}) {
  let cloud = false, apiRoot = API_ROOT, candidateFile, walletFile;
  const seen = new Set();
  try {
    for (let index = 0; index < argv.length; index++) {
      const flag = argv[index];
      if (seen.has(flag)) throw new Error('arguments');
      seen.add(flag);
      if (flag === '--inspect') cloud = true;
      else if (['--api-root', '--candidate', '--wallet-evidence'].includes(flag)) {
        const value = argv[++index];
        if (!value || value.startsWith('--')) throw new Error('arguments');
        if (flag === '--api-root') apiRoot = resolve(value);
        else if (flag === '--candidate') candidateFile = value;
        else walletFile = value;
      } else throw new Error('arguments');
    }
    const contracts = await load(apiRoot);
    const candidate = candidateFile ? contracts.wallet.readEvidenceFile(candidateFile) : null;
    const walletReport = walletFile ? contracts.wallet.evaluateHostedPreflight(contracts.wallet.readEvidenceFile(walletFile)) : null;
    const hosted = cloud ? await inspect() : null;
    const plan = buildPlan({ candidate, hosted, walletReport, contracts,
      sources: { web: sourceRefs(WEB_ROOT), api: sourceRefs(apiRoot) } });
    return { exitCode: 1, report: { hosted, plan } }; // Always blocked for execution.
  } catch { return { exitCode: 2, report: { mode: 'refused', code: 'arguments_or_contract_input_invalid',
    authority: 'none', releasePermitted: false, activationPermitted: false } }; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { report, exitCode } = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exitCode = exitCode;
}
