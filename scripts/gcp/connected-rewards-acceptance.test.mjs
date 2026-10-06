import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectHosted, TARGETS, FLAGS, failureCode } from './connected-rewards-acceptance-cloud.mjs';
import { buildPlan, existingContracts, runCli, WORKSTREAMS } from './connected-rewards-acceptance.mjs';

const CANARY = 'private-token-person@example.invalid';
const sha = char => char.repeat(40);
const hex = char => char.repeat(64);
const contracts = await existingContracts();
const revisionFor = target => `${target.service}-00001-abc`;
const row = name => ({ spec: { containers: { env: { name } } } });
const runner = (calls, override = () => undefined) => async args => {
  calls.push(args);
  const replacement = override(args);
  if (replacement !== undefined) return replacement;
  if (args[0] === 'projects') return { projectId: 'accqui-rewards-staging', token: CANARY };
  const target = TARGETS.find(item => args.includes(`--project=${item.project}`) &&
    (args.includes(item.service) || args.includes(revisionFor(item)) || args.includes(`--service=${item.service}`)));
  if (args[0] === 'secrets') return [];
  if (args[1] === 'jobs') throw { stderr: `NOT_FOUND ${CANARY}` };
  if (args[1] === 'services') {
    if (args.some(arg => arg.startsWith('--flatten'))) return [{ status: { traffic: {
      revisionName: revisionFor(target), percent: 100, tag: 'baseline', token: CANARY,
    } } }];
    return { metadata: { name: target.service }, status: { latestReadyRevisionName: `${target.service}-00002-def` } };
  }
  if (args[1] === 'revisions') {
    if (args.some(arg => arg.startsWith('--filter'))) return [{ ...row(FLAGS[0]), metadata: { name: revisionFor(target) } }];
    if (args.some(arg => arg.startsWith('--flatten'))) return [row(FLAGS[0]), row('GOOGLE_WALLET_ISSUER_ID'), row('DATABASE_PASSWORD')];
    return { metadata: { name: revisionFor(target) }, status: { imageDigest: `registry@sha256:${hex('a')}` },
      spec: { env: { secret: CANARY } } };
  }
  throw new Error('unexpected call');
};
const candidate = () => ({
  schemaVersion: 1, apiSource: sha('a'), webSource: sha('b'),
  apiImage: `sha256:${hex('c')}`, webImage: `sha256:${hex('d')}`,
  configurationSha256: hex('e'), migrationManifestSha256: hex('f'),
  workerCommits: Object.fromEntries(WORKSTREAMS.map(key => [key, sha('a')])),
  receipts: Object.fromEntries(buildPlan().checks.filter(check => check.code === 'independent_receipt_missing').map(check => [check.id, hex('a')])),
  trafficSteps: [10, 100], // Synthetic owner schedule, never a product default.
});

test('live adapter pins projects/services/region and distinguishes serving from latest-ready', async () => {
  const calls = [], receipt = await inspectHosted({ run: runner(calls), now: () => '2026-10-06T20:00:00.000Z' });
  assert.equal(receipt.authentication.outcome, 'pass');
  assert.equal(receipt.services.length, 4);
  for (const service of receipt.services) {
    assert.equal(service.outcome, 'pass');
    assert.notEqual(service.value.traffic[0].revision, service.value.latestReadyRevision);
    assert.equal(service.value.revisions[0].imageDigest, `sha256:${hex('a')}`);
    assert.deepEqual(service.value.revisions[0].flags[FLAGS[0]], { configured: true, enabled: true });
    assert.deepEqual(service.value.revisions[0].flags[FLAGS[1]], { configured: false, enabled: false });
    assert.deepEqual(service.value.revisions[0].googleConfigurationNames, ['GOOGLE_WALLET_ISSUER_ID']);
  }
  assert.equal(JSON.stringify(receipt).includes(CANARY), false);
  assert.equal(JSON.stringify(receipt).includes('DATABASE_PASSWORD'), false);
  assert.equal(receipt.schema.outcome, 'unverified');
  assert.equal(receipt.existingReadOnlySchemaJob.code, 'resource_missing');
  assert.equal(receipt.releasePermitted, false);
  for (const args of calls) {
    assert.ok(args.some(arg => arg.startsWith('--format=json(')));
    assert.equal(args.includes('--format=json'), false);
    assert.equal(args.some(arg => /^(access|execute|create|update|deploy|replace|delete|print-access-token)$/.test(arg)), false);
    assert.ok(args.includes('--project=accqui-rewards-staging') || args.includes('--project=accqui-rewards-production') || args[0] === 'projects');
    const format = args.find(arg => arg.startsWith('--format='));
    assert.equal(/value|payload|password|token/i.test(format), false);
  }
});

test('expired auth stops after one safe read with a single local checkpoint', async () => {
  let calls = 0;
  const receipt = await inspectHosted({ run: async () => { calls++; throw { stderr: `invalid_grant reauth ${CANARY}` }; } });
  assert.equal(calls, 1);
  assert.equal(receipt.authentication.code, 'authentication_required');
  assert.match(receipt.authenticationCheckpoint, /gcloud auth login/);
  assert.deepEqual(receipt.services, []);
  assert.equal(JSON.stringify(receipt).includes(CANARY), false);
});

test('denial and unavailable auth stay unverified without misleading expiry instruction', async () => {
  for (const stderr of ['PERMISSION_DENIED', 'network unavailable']) {
    const receipt = await inspectHosted({ run: async () => { throw { stderr }; } });
    assert.equal(receipt.authentication.outcome, 'unverified');
    assert.equal(receipt.authenticationCheckpoint, null);
  }
  assert.equal(failureCode({ code: 'ENOENT' }), 'gcloud_unavailable');
});

test('unknown/invalid traffic cannot become a rollback baseline', async () => {
  for (const override of [
    () => [{ status: { traffic: { revisionName: CANARY, percent: 100 } } }],
    () => [{ status: { traffic: { revisionName: 'valid-revision', percent: 99 } } }],
    () => [],
  ]) {
    const receipt = await inspectHosted({ run: runner([], args => args[1] === 'services' &&
      args.some(arg => arg.startsWith('--flatten')) ? override() : undefined) });
    assert.ok(receipt.services.every(service => service.outcome === 'unverified'));
    assert.equal(buildPlan({ hosted: receipt }).rollback.observedBaseline.length, 0);
  }
});

test('flags reject unexpected names and duplicate declarations without values/error leakage', async () => {
  for (const mode of ['duplicate', 'unexpected']) {
    const receipt = await inspectHosted({ run: runner([], args => {
      if (args[1] !== 'revisions' || !args.some(arg => arg.startsWith('--flatten'))) return;
      if (mode === 'unexpected' && args.some(arg => arg.startsWith('--filter'))) return [row(CANARY)];
      if (mode === 'duplicate' && !args.some(arg => arg.startsWith('--filter'))) return [row(FLAGS[0]), row(FLAGS[0])];
    }) });
    assert.ok(receipt.services.every(service => service.outcome === 'unverified'));
    assert.equal(JSON.stringify(receipt).includes(CANARY), false);
  }
});

test('numeric project Wallet secret metadata has no certificate-validity/access claim', async () => {
  const calls = [];
  const receipt = await inspectHosted({ run: runner(calls, args => {
    if (args[0] !== 'secrets' || !args.includes('--project=accqui-rewards-production')) return;
    if (args[1] === 'list') return [{ name: 'projects/351995872901/secrets/accqui-wallet-apple-certificate-production', payload: CANARY }];
    return [{ name: 'projects/351995872901/secrets/accqui-wallet-apple-certificate-production/versions/1', state: 'ENABLED', payload: CANARY }];
  }) });
  const secret = receipt.walletSecrets[1].value.secrets[0];
  assert.deepEqual(secret.versions, [{ version: '1', state: 'ENABLED' }]);
  assert.equal(secret.certificateValidity, 'unverified');
  assert.equal(secret.runtimeAccess, 'unverified');
  assert.equal(receipt.walletSecrets[1].value.payloadAccessed, false);
  assert.equal(JSON.stringify(receipt).includes(CANARY), false);
});

test('unknown project or secret namespace is refused before any version read', async () => {
  const calls = [];
  const receipt = await inspectHosted({ run: runner(calls, args => args[0] === 'secrets' && args[1] === 'list'
    ? [{ name: 'projects/other-project/secrets/accqui-wallet-key' }] : undefined) });
  assert.ok(receipt.walletSecrets.every(item => item.outcome === 'unverified'));
  assert.equal(calls.some(args => args[0] === 'secrets' && args[1] === 'versions'), false);
});

test('existing readonly job existence is never schema acceptance or job execution', async () => {
  const receipt = await inspectHosted({ run: runner([], args => args[1] === 'jobs'
    ? { metadata: { name: 'accqui-verify-migration-auth-20260912-4j9cs' } } : undefined) });
  assert.equal(receipt.existingReadOnlySchemaJob.value.available, true);
  assert.equal(receipt.schema.outcome, 'unverified');
});

test('default plan reuses actual contracts, preserves economics and all release gates', () => {
  const plan = buildPlan({ contracts });
  assert.deepEqual(plan.reusedContracts.requiredCapabilities, ['catalogue-personalization', 'rent', 'partner-operations', 'events']);
  assert.equal(plan.reusedContracts.extensionPlannerMaximumMigration, 39);
  assert.ok(plan.reusedContracts.walletGateNames.includes('device'));
  assert.ok(plan.blockers.includes('migration045'));
  assert.ok(plan.blockers.includes('externalEvidenceDrain'));
  assert.equal(plan.evidenceFence051.readyEvidenceReadBarrier, false);
  assert.equal(plan.economics.lifetimePilotCap, 0);
  assert.equal(plan.economics.monthlyPointsCap, 1500);
  assert.equal(plan.activationPermitted, false);
  assert.ok(plan.phases.every(phase => !phase.executable));
});

test('complete caller hash references and flags cannot approve phases', () => {
  const plan = buildPlan({ candidate: candidate(), contracts });
  assert.equal(plan.checks[0].outcome, 'pass');
  assert.ok(plan.blockers.includes('currentDurableApproval'));
  assert.ok(plan.blockers.includes('naturalPersonRisk'));
  assert.ok(plan.blockers.includes('superAdminTermsBudgetDates'));
  assert.equal(plan.proposedCandidateTags.normalTrafficPercent, 0);
  assert.equal(plan.releasePermitted, false);
  assert.equal(Object.isFrozen(plan.pins.workerCommits), true);
});

test('missing commits, 045, source approval, provider, budgets and devices remain explicit', () => {
  const input = candidate(); input.workerCommits.parent = null; input.receipts.migration045 = null;
  const plan = buildPlan({ candidate: input, contracts });
  for (const gate of ['commit_parent', 'migration045', 'sourceApproval', 'providerConnections', 'superAdminTermsBudgetDates', 'physicalIphone', 'physicalAndroid']) {
    assert.ok(plan.blockers.includes(gate));
  }
});

test('rejects mutable images, extra approval booleans and malformed traffic schedules', () => {
  for (const mutate of [input => input.apiImage = 'registry:latest', input => input.approved = true,
    input => input.trafficSteps = [100, 10], input => input.trafficSteps = [], input => input.apiSource = sha('0')]) {
    const input = candidate(); mutate(input);
    const plan = buildPlan({ candidate: input, contracts });
    assert.equal(plan.checks[0].outcome, 'fail');
    assert.equal(plan.pins, null);
    assert.equal(plan.proposedCandidateTags, null);
  }
});

test('existing Wallet evaluator cannot supply connected rollout authority', () => {
  const walletReport = contracts.wallet.evaluateHostedPreflight({ approved: true });
  const plan = buildPlan({ candidate: candidate(), walletReport, contracts });
  assert.equal(walletReport.hostedAcceptance, 'unverified');
  assert.ok(plan.blockers.includes('wallet_candidate_parity'));
  assert.equal(plan.releasePermitted, false);
});

test('default CLI makes no cloud calls; invalid arguments refuse before contracts/cloud', async () => {
  let cloud = 0, loads = 0;
  const result = await runCli([], { inspect: async () => { cloud++; }, load: async () => { loads++; return contracts; } });
  assert.equal(result.exitCode, 1); assert.equal(cloud, 0); assert.equal(loads, 1);
  for (const args of [['--execute'], ['--inspect', '--inspect'], ['--candidate'], ['--api-root', '--inspect']]) {
    const refusal = await runCli(args, { load: async () => { throw new Error(CANARY); }, inspect: async () => { cloud++; } });
    assert.equal(refusal.exitCode, 2);
    assert.equal(JSON.stringify(refusal).includes(CANARY), false);
  }
  assert.equal(cloud, 0);
});

test('production mutation and all secret payload/token/log executors are absent', () => {
  const source = readFileSync(new URL('./connected-rewards-acceptance-cloud.mjs', import.meta.url), 'utf8');
  assert.equal(/\['(?:builds|logging|auth|sql)'/.test(source), false);
  assert.equal(/\['run', '(?:services|jobs)', '(?:update|execute|create|delete|replace)'/.test(source), false);
  assert.equal(/\['secrets', 'versions', 'access'/.test(source), false);
});

test('enabled new hosted gate fails while a preexisting redemption flag is preserved', async () => {
  const receipt = await inspectHosted({ run: runner([]) });
  const plan = buildPlan({ hosted: receipt });
  assert.equal(plan.checks.find(row => row.id === 'new_feature_gates_disabled').outcome, 'fail');
  const clean = structuredClone(receipt);
  for (const service of clean.services) {
    service.value.revisions[0].flags[FLAGS[0]].enabled = false;
    service.value.revisions[0].flags.REWARDS_REDEMPTIONS_ENABLED.enabled = true;
  }
  const preserved = buildPlan({ hosted: clean });
  assert.equal(preserved.checks.find(row => row.id === 'new_feature_gates_disabled').outcome, 'pass');
  assert.equal(preserved.rollback.observedBaseline[0].revisions[0].flags.REWARDS_REDEMPTIONS_ENABLED.enabled, true);
  assert.equal(preserved.releasePermitted, false);
});

test('only exact assigned service objects enter the live read adapter', async () => {
  const { inspectService } = await import('./connected-rewards-acceptance-cloud.mjs');
  let calls = 0;
  await assert.rejects(inspectService({ ...TARGETS[0] }, async () => { calls++; }));
  assert.equal(calls, 0);
});

test('normal-traffic digest reads skip tagged-only images but retain exact tag map', async () => {
  const calls = [];
  const receipt = await inspectHosted({ run: runner(calls, args => {
    if (args[1] === 'services' && args.some(arg => arg.startsWith('--flatten'))) {
      const target = TARGETS.find(item => args.includes(item.service));
      return [{ status: { traffic: { revisionName: revisionFor(target), percent: 100 } } },
        { status: { traffic: { revisionName: `${target.service}-00099-xyz`, tag: 'retained-only' } } }];
    }
  }) });
  for (const service of receipt.services) {
    assert.equal(service.outcome, 'pass');
    assert.equal(service.value.revisions.length, 1);
    assert.equal(service.value.traffic[1].tag, 'retained-only');
  }
  assert.equal(calls.some(args => args.includes('accqui-rewards-api-staging-00099-xyz')), false);
});
