// Explicit local acceptance only. Reuses cached Docker/pg; no pull, credentials,
// inherited Docker configuration, provider, hosted database or scheduler call.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const docker = '/usr/local/bin/docker';
const node = process.execPath;
const config = mkdtempSync(join(root, '.return-reminders-docker-'));
const env = { PATH: '/usr/bin:/bin:/usr/local/bin', TZ: 'UTC', NODE_ENV: 'test' as const };
const prefix = ['--host', 'unix:///var/run/docker.sock', '--config', config];
const suffix = randomUUID();
const network = `return-reminders-net-${suffix}`;
const cluster = `return-reminders-pg-${suffix}`;
let networkCreated = false;
let clusterCreated = false;

function command(args: string[], tolerate = false): string | null {
  const result = spawnSync(docker, [...prefix, ...args], { env, encoding: 'utf8', timeout: 30_000 });
  if (result.error || result.status !== 0) {
    if (tolerate) return null;
    // Do not print Docker environment/configuration or database input values.
    throw new Error(`Disposable local PostgreSQL ${args[0]} failed.`);
  }
  return result.stdout.trim();
}

try {
  const image = command(['image', 'inspect', 'postgres:17-alpine', '--format', '{{.Id}}']);
  if (!image || !/^sha256:[0-9a-f]{64}$/.test(image)) throw new Error('Cached immutable PostgreSQL image required.');
  console.log(`Cached PostgreSQL image: ${image}`);
  command(['network', 'create', '--opt', 'com.docker.network.bridge.enable_ip_masquerade=false',
    '--label', 'accqui.return-reminders.test=true', network]);
  networkCreated = true;
  command(['run', '--detach', '--rm', '--pull', 'never', '--name', cluster, '--network', network,
    '--label', 'accqui.return-reminders.test=true', '--publish', '127.0.0.1::5432',
    '--tmpfs', '/var/lib/postgresql/data:rw', '--env', 'PGDATA=/var/lib/postgresql/data/pgdata',
    '--env', 'POSTGRES_DB=accqui_platform', '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', image]);
  clusterCreated = true;
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (command(['exec', cluster, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'accqui_platform'], true) !== null) {
      ready = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error('Disposable PostgreSQL startup failed.');
  const port = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(command(['port', cluster, '5432/tcp']) ?? '')?.[1];
  if (!port || Number(port) > 65535) throw new Error('Exact loopback random port required.');
  const result = spawnSync(node, ['--test', '--test-reporter=spec',
    'tests/rewards-boundary/rewards-return-reminders-postgres.integration.ts'], {
    cwd: root,
    env: { ...env, RETURN_REMINDERS_LOCAL_POSTGRES: '1', RETURN_REMINDERS_LOCAL_POSTGRES_PORT: port },
    stdio: 'inherit', timeout: 120_000,
  });
  if (result.error || result.status !== 0) throw new Error('Return-reminder local PostgreSQL acceptance failed.');
} finally {
  // Exact fresh task-owned resources only, never a user's container/network.
  const clusterRemoved = !clusterCreated || command(['rm', '--force', cluster], true) !== null;
  const networkRemoved = !networkCreated || command(['network', 'rm', network], true) !== null;
  rmdirSync(config);
  if (!clusterRemoved || !networkRemoved) throw new Error(`Cleanup required for exact task resources: ${cluster}, ${network}.`);
  console.log('Task-owned PostgreSQL container/network/config removed; no persistent volume.');
}
