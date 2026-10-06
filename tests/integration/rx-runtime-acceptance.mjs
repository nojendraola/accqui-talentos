// Repeatable bounded synthetic driver. No install, build, database or cloud job.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventory } from './rx-runtime-inventory.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
let backend = resolve(root, '../accqui-sx-api-integration-20261006');
let web = root;
let inventoryOnly = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--backend-root' && args[i + 1]) backend = resolve(args[++i]);
  else if (args[i] === '--web-root' && args[i + 1]) web = resolve(args[++i]);
  else if (args[i] === '--inventory-only') inventoryOnly = true;
  else throw new Error('Use --backend-root/--web-root <local checkout> and/or --inventory-only');
}
assert.ok(Number(process.versions.node.split('.')[0]) === 22, 'Use the assigned Node22 runtime');
const before = inventory(web, backend);
if (inventoryOnly) {
  console.log(JSON.stringify(before, null, 2));
} else {
  const required = ['backend/src/loyalty/merchant-loyalty-club-binding.ts', 'src/lib/messaging/rewards-return-reminders-dispatch-authority.ts'];
  const missing = [...before.sources.backend, ...before.sources.web].filter(source => source.missing && required.includes(source.path));
  assert.equal(missing.length, 0, `Missing integrated seams: ${missing.map(source => source.path).join(', ')}. Use source roots containing final worker commits; --inventory-only reports partial snapshots.`);
  const cache = resolve(root, '../accqui-policy-controls-api-v1/backend/package.json');
  const environment = { PATH: '/usr/bin:/bin', TZ: 'UTC', NODE_ENV: 'test', CI: 'true',
    RX_ACCEPTANCE_BACKEND_ROOT: backend, RX_ACCEPTANCE_WEB_ROOT: web };
  const hook = `import {createRequire,registerHooks} from 'node:module';import {pathToFileURL} from 'node:url';
const cache=createRequire(${JSON.stringify(cache)});
registerHooks({resolve(s,c,n){if(!s.startsWith('.')&&!s.startsWith('/')&&!s.includes(':')&&!c.parentURL?.includes('/node_modules/'))
return {url:pathToFileURL(cache.resolve(s)).href,shortCircuit:true};return n(s,c);}});`;
  function run(label, argv) {
    console.log(`Synthetic acceptance: ${label}`);
    const result = spawnSync(process.execPath, argv, { cwd: root, env: environment, stdio: 'inherit', timeout: 60000 });
    assert.ok(!result.error && result.status === 0, `${label} failed or exceeded 60s: ${result.error?.message ?? result.status}`);
  }
  run('backend runtime/Club/referral seams (SQL doubles, no PostgreSQL)', [
    '--import', `data:text/javascript,${encodeURIComponent(hook)}`, '--test', '--test-reporter=spec',
    'tests/integration/rx-runtime-backend.spec.mjs',
  ]);
  run('web report links and reminder/dispatch refusal (synthetic ports)', [
    'node_modules/vitest/vitest.mjs', 'run', '--config', 'tests/integration/rx-runtime-vitest.config.ts',
    '--configLoader', 'runner', '--no-cache',
  ]);
  run('scoped acceptance TypeScript', ['tests/integration/rx-runtime-typecheck.mjs']);
  const after = inventory(web, backend);
  assert.deepEqual(after, before, 'Sources changed while acceptance ran; rerun on a frozen snapshot');
  const partial = [...after.sources.backend, ...after.sources.web,
    ...after.connectedSources.backend, ...after.connectedSources.web].some(source => source.missing);
  console.log(JSON.stringify({ status: partial ? 'synthetic_pass_partial_composition_release_blocked' : 'synthetic_pass_release_blocked', ...after }, null, 2));
}
