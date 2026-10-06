/** Exact-target metadata adapter. No token minting, secret access, job execution,
 * logging reads, account listing or cloud mutation. Never export raw errors. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const MAX_INSPECTION_MS = 120_000;
export const TARGETS = Object.freeze([
  { project: 'accqui-rewards-staging', service: 'accqui-rewards-api-staging', kind: 'api' },
  { project: 'accqui-rewards-staging', service: 'accqui-web-rewards-staging', kind: 'web' },
  { project: 'accqui-rewards-production', service: 'accqui-rewards-api-production', kind: 'api' },
  { project: 'accqui-rewards-production', service: 'accqui-web-rewards-production', kind: 'web' },
].map(Object.freeze));
export const FLAGS = Object.freeze([
  'REWARDS_PRIVACY_CASES_ENABLED', 'REWARDS_RENT_CHALLENGES_ENABLED',
  'REWARDS_CLUB_ADMIN_ENABLED', 'REWARDS_NATIVE_WALLETS_ENABLED',
  'REWARDS_NATIVE_WALLET_HTTP_ENABLED', 'REWARDS_NATIVE_WALLET_EXCHANGE_ENABLED',
  'REWARDS_REFERRAL_RULES_ENABLED', 'REWARDS_REFERRAL_EXECUTION_ENABLED',
  'REWARDS_REFERRAL_CAMPAIGNS_ENABLED', 'REWARDS_REFERRAL_ATTRIBUTION_ENABLED',
  'REWARDS_RENTER_CLUB_ENABLED', 'REWARDS_PARTNER_REPORTS_ENABLED',
  'REWARDS_RETURN_REMINDERS_ENABLED', 'REWARDS_CAMPAIGN_PRODUCER_ENABLED',
  'REWARDS_MARKETING_ENABLED', 'REWARDS_MARKETING_DELIVERY_ENABLED', 'REWARDS_FINANCIAL_WRITES_ENABLED',
  'REWARDS_REDEMPTIONS_ENABLED',
]);
const REVISION = /^[a-z][a-z0-9-]{0,62}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REGION = '--region=europe-west2';
const FORMAT_SERVICE = '--format=json(metadata.name,status.latestReadyRevisionName)';
const GOOGLE_NAMES = /^(?:REWARDS_)?(?:NATIVE_)?(?:GOOGLE_WALLET|WALLET_GOOGLE)_[A-Z0-9_]+$/;
const APPLE_NAMES = /^(?:REWARDS_)?(?:NATIVE_)?(?:APPLE_WALLET|WALLET_APPLE|WALLET_PROTECTION)_[A-Z0-9_]+$/;
const PROJECT_NUMBERS = { 'accqui-rewards-staging': '872601241637', 'accqui-rewards-production': '351995872901' };
const secretPattern = project => new RegExp(`^projects/(?:${project}|${PROJECT_NUMBERS[project]})/secrets/accqui-[a-z0-9-]*wallet[a-z0-9-]*$`);
const digest = value => {
  if (typeof value !== 'string') return null;
  const suffix = value.split('@').at(-1);
  return DIGEST.test(suffix) ? suffix : null;
};
const revision = value => typeof value === 'string' && REVISION.test(value) ? value : null;
const refuse = () => { throw new Error('metadata_invalid'); };

export function failureCode(error) {
  if (error?.message === 'metadata_invalid') return 'metadata_projection_invalid';
  if (error?.message === 'inspection_deadline') return 'inspection_deadline';
  const message = String(error?.stderr ?? '');
  if (/reauth|invalid_grant|refresh.*token|expired|UNAUTHENTICATED|no active account/i.test(message)) return 'authentication_required';
  if (/PERMISSION_DENIED|forbidden|403/i.test(message)) return 'permission_denied';
  if (/NOT_FOUND|not found|does not exist|cannot find|404/i.test(message)) return 'resource_missing';
  if (error?.code === 'ENOENT') return 'gcloud_unavailable';
  return 'inspection_unavailable';
}

// Only internally constructed argv reaches this process. Limits cover stderr as
// well as stdout; no fallback retries or credential-bearing output is printed.
export async function gcloudJson(args) {
  const { stdout } = await exec('/opt/homebrew/bin/gcloud', [...args, '--quiet'], {
    encoding: 'utf8', timeout: 15_000, maxBuffer: 128 * 1024,
    env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin',
      HOME: process.env.HOME, CLOUDSDK_CORE_DISABLE_PROMPTS: '1',
      CLOUDSDK_CORE_DISABLE_USAGE_REPORTING: 'true' },
  });
  return JSON.parse(stdout);
}
async function observed(operation) {
  try { return { outcome: 'pass', value: await operation() }; }
  catch (error) { return { outcome: 'unverified', code: failureCode(error) }; }
}

/** Re-project even whitelisted CLI responses; injected test errors/extra fields
 * can never become receipt text. Flags have no string-value output. */
export function projectRevision(target, data, names, enabledNames) {
  if (!revision(data?.metadata?.name)) refuse();
  const entries = names?.spec?.containers?.[0]?.env ?? [];
  const enabled = enabledNames?.spec?.containers?.[0]?.env ?? [];
  if (!Array.isArray(entries) || !Array.isArray(enabled) || entries.length > 512 || enabled.length > 512) refuse();
  const configured = entries.map(entry => entry.name);
  if (new Set(configured).size !== configured.length) refuse();
  const trueNames = new Set(enabled.map(entry => entry.name));
  if ([...trueNames].some(name => !FLAGS.includes(name) || !configured.includes(name))) refuse();
  return {
    revision: revision(data.metadata.name), imageDigest: digest(data?.status?.imageDigest),
    flags: Object.fromEntries(FLAGS.map(name => [name, {
      configured: configured.includes(name), enabled: trueNames.has(name),
    }])),
    // Presence only. Never interpret env/secret references as provider approval.
    googleConfigurationNames: configured.filter(name => GOOGLE_NAMES.test(name)).sort(),
    appleConfigurationNames: configured.filter(name => APPLE_NAMES.test(name)).sort(),
    kind: target.kind,
  };
}

export async function inspectService(target, run = gcloudJson) {
  if (!TARGETS.includes(target)) refuse();
  const common = [`--project=${target.project}`, REGION];
  const service = await run(['run', 'services', 'describe', target.service, ...common, FORMAT_SERVICE]);
  const rows = await run(['run', 'services', 'describe', target.service, ...common,
    '--flatten=status.traffic[]', '--format=json(status.traffic.revisionName,status.traffic.percent,status.traffic.tag)']);
  if (service?.metadata?.name !== target.service || !Array.isArray(rows) || rows.length > 16) refuse();
  const traffic = rows.map(entry => {
    const row = entry?.status?.traffic;
    const name = revision(row.revisionName), tag = row.tag == null ? null : revision(row.tag);
    const percent = row.percent ?? 0;
    if (!name || (row.tag != null && !tag) || !Number.isInteger(percent) || percent < 0 || percent > 100) refuse();
    return { revision: name, percent, tag };
  });
  if (traffic.reduce((total, row) => total + row.percent, 0) !== 100) refuse();
  const revisions = [];
  for (const name of new Set(traffic.filter(row => row.percent > 0).map(row => row.revision))) {
    const data = await run(['run', 'revisions', 'describe', name, ...common,
      '--format=json(metadata.name,status.imageDigest)']);
    const nameRows = await run(['run', 'revisions', 'describe', name, ...common,
      '--flatten=spec.containers[].env[]', '--format=json(spec.containers.env.name)']);
    if (!Array.isArray(nameRows) || nameRows.length > 512) refuse();
    const names = { spec: { containers: [{ env: nameRows.map(row => ({ name: row?.spec?.containers?.env?.name })) }] } };
    // Filter at gcloud's projection boundary BEFORE output: only whitelisted
    // names whose value is exactly true are returned; values are never returned.
    const rows = await run(['run', 'revisions', 'list', `--service=${target.service}`, ...common,
      '--flatten=spec.containers[].env[]',
      `--filter=metadata.name=${name} AND spec.containers.env.name=(${FLAGS.join(' ')}) AND spec.containers.env.value=true`,
      '--format=json(metadata.name,spec.containers.env.name)', `--limit=${FLAGS.length + 1}`]);
    if (!Array.isArray(rows) || rows.length > FLAGS.length) refuse();
    if (rows.some(row => row?.metadata?.name !== name)) refuse();
    if (data?.metadata?.name !== name) refuse();
    const enabledNames = { spec: { containers: [{ env: rows.map(row => ({ name: row?.spec?.containers?.env?.name })) }] } };
    revisions.push(projectRevision(target, data, names, enabledNames));
  }
  return { ...target, latestReadyRevision: revision(service.status.latestReadyRevisionName),
    traffic, revisions, observationOnly: true, taggedRevisionImages: 'unverified-no-normal-traffic',
    flagMeaning: 'exact-true-only; configured-invalid-values-not-validated' };
}

async function walletSecrets(run, project) {
  const result = await run(['secrets', 'list', `--project=${project}`,
    '--filter=name~accqui-.*wallet', '--format=json(name)', '--limit=16']);
  if (!Array.isArray(result) || result.length >= 16) refuse();
  const secrets = [];
  for (const item of result) {
    if (typeof item.name !== 'string' || !secretPattern(project).test(item.name)) refuse();
    const secret = item.name.split('/').at(-1);
    const versions = await run(['secrets', 'versions', 'list', secret, `--project=${project}`,
      '--format=json(name,state)', '--limit=16']);
    if (!Array.isArray(versions) || versions.length >= 16) refuse();
    secrets.push({ name: secret, versions: versions.map(row => {
      const version = row?.name?.match(/\/versions\/([1-9][0-9]*)$/)?.[1];
      if (!version || !['ENABLED', 'DISABLED', 'DESTROYED'].includes(row.state)) refuse();
      return { version, state: row.state };
    }), certificateValidity: 'unverified', runtimeAccess: 'unverified' });
  }
  return { project, secrets, payloadAccessed: false, googleIssuerApproval: 'unverified' };
}

export async function inspectHosted({ run = gcloudJson, now = () => new Date().toISOString() } = {}) {
  const deadline = Date.now() + MAX_INSPECTION_MS;
  const rawRun = run;
  run = async args => {
    if (Date.now() >= deadline) throw new Error('inspection_deadline');
    const result = await rawRun(args);
    if (Date.now() >= deadline) throw new Error('inspection_deadline');
    return result;
  }; // Native gcloud has an additional 15-second process bound per call.
  const auth = await observed(async () => {
    const project = await run(['projects', 'describe', 'accqui-rewards-staging', '--format=json(projectId)']);
    if (project.projectId !== 'accqui-rewards-staging') refuse();
    return { freshness: 'authenticated-read-succeeded', accountExposed: false, tokenExposed: false };
  });
  const receipt = { schemaVersion: 1, mode: 'read-only-cloud-metadata', observedAt: now(),
    authority: 'none', authentication: auth, services: [], walletSecrets: [],
    schema: { outcome: 'unverified', code: 'no_existing_read_only_schema_receipt' },
    releasePermitted: false, activationPermitted: false };
  if (auth.outcome !== 'pass') {
    receipt.authenticationCheckpoint = auth.code === 'authentication_required'
      ? 'Run gcloud auth login locally for the existing authorised operator, then rerun --inspect; do not paste tokens.'
      : null;
    return receipt; // One checkpoint; no 20 repeated authentication failures.
  }
  const results = await Promise.allSettled(TARGETS.map(async target => ({
    ...target, ...await observed(() => inspectService(target, run)),
  })));
  receipt.services = results.map((result, index) => result.status === 'fulfilled'
    ? result.value : { ...TARGETS[index], outcome: 'unverified', code: 'inspection_unavailable' });
  const projects = ['accqui-rewards-staging', 'accqui-rewards-production'];
  const secretResults = await Promise.allSettled(projects.map(async project => ({
    project, ...await observed(() => walletSecrets(run, project)),
  })));
  receipt.walletSecrets = secretResults.map((result, index) => result.status === 'fulfilled'
    ? result.value : { project: projects[index], outcome: 'unverified', code: 'inspection_unavailable' });
  // This exact historical job was read-only, unlike accqui-rewards-migrate-*. Its
  // metadata is not its schema result, and it is NEVER executed or recreated.
  receipt.existingReadOnlySchemaJob = await observed(async () => {
    const data = await run(['run', 'jobs', 'describe', 'accqui-verify-migration-auth-20260912-4j9cs',
      '--project=accqui-rewards-staging', REGION, '--format=json(metadata.name)']);
    if (data?.metadata?.name !== 'accqui-verify-migration-auth-20260912-4j9cs') refuse();
    return { available: true, schemaResult: 'unverified' };
  });
  receipt.completedAt = now();
  return receipt;
}
