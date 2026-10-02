// Cache-only, fresh local PG17. No inherited URLs, cloud auth or Docker context.
import { mkdtempSync, rmdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const docker = ['/usr/local/bin/docker', '/opt/homebrew/bin/docker']
  .find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
if (!docker || !statSync('/var/run/docker.sock', { throwIfNoEntry: false })?.isSocket()) {
  throw new Error('Local Docker Unix socket is required; no remote fallback.');
}
const config = mkdtempSync(join(tmpdir(), 'accqui-marketing-pg-'));
const prefix = ['--host', 'unix:///var/run/docker.sock', '--config', config];
const env = { PATH: '/usr/bin:/bin:/usr/local/bin', TZ: 'UTC' };
function command(args, tolerate = false) {
  const result = spawnSync(docker, [...prefix, ...args], { env, encoding: 'utf8', stdio: 'pipe', timeout: 120_000 });
  if (result.error || result.status !== 0) {
    if (tolerate) return null;
    throw new Error(`Local Docker ${args[0]} failed.`);
  }
  return result.stdout.trim();
}
const suffix = randomUUID();
const network = `accqui-marketing-net-${suffix}`;
const cluster = `accqui-marketing-pg-${suffix}`;
let networkCreated = false, clusterCreated = false;
try {
  const image = command(['image', 'inspect', 'postgres:17-alpine', '--format', '{{.Id}}']);
  const node = '/opt/homebrew/opt/node@22/bin/node';
  if (!/^v22\./.test(spawnSync(node, ['--version'], { env, encoding: 'utf8' }).stdout)) throw new Error('Local Node 22 is required.');
  command(['network', 'create', '--opt', 'com.docker.network.bridge.enable_ip_masquerade=false', '--label', 'accqui.marketing.integration=true', network]);
  networkCreated = true;
  command(['run', '--detach', '--rm', '--pull', 'never', '--name', cluster,
    '--label', 'accqui.marketing.integration=true', '--network', network,
    '--publish', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data:rw',
    '--env', 'PGDATA=/var/lib/postgresql/data/pgdata', '--env', 'POSTGRES_DB=accqui_platform',
    '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', image]);
  clusterCreated = true;
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (command(['exec', cluster, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'accqui_platform'], true) !== null) { ready = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error('Disposable PostgreSQL did not become ready.');
  const port = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(command(['port', cluster, '5432/tcp']))?.[1];
  if (!port || Number(port) > 65535) throw new Error('Expected random localhost-only port.');
  const result = spawnSync(node, ['--test', '--test-reporter=spec', 'tests/gcp/marketing-suppression-postgres.test.mjs'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: { ...env, MARKETING_LOCAL_POSTGRES: '1', MARKETING_LOCAL_POSTGRES_PORT: port },
    stdio: 'inherit', timeout: 120_000,
  });
  if (result.error || result.status !== 0) throw new Error('Local marketing PostgreSQL tests failed.');
} finally {
  const removedCluster = !clusterCreated || command(['rm', '--force', cluster], true) !== null;
  const removedNetwork = !networkCreated || command(['network', 'rm', network], true) !== null;
  rmdirSync(config);
  if (!removedCluster || !removedNetwork) throw new Error('Task-owned PostgreSQL cleanup failed.');
  console.log('Task-owned PostgreSQL and network removed; no persistent data volume.');
}
