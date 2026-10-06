import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/playwright.yml', import.meta.url), 'utf8');
const config = readFileSync(new URL('../../playwright.config.ts', import.meta.url), 'utf8');
const boundary = readFileSync(new URL('../e2e/rewards-daily-workspace.spec.ts', import.meta.url), 'utf8');

function assertProductionJob(source) {
  const general = source.split('\n  events:')[0];
  const build = general.indexOf('      - name: Build\n        run: npm run build');
  const browser = general.indexOf('      - name: Run Playwright tests\n');
  assert.ok(build >= 0 && browser > build, 'the actual application build runs before browser acceptance');
  const step = general.slice(browser).split('\n      # Upload')[0];
  assert.match(step, /PLAYWRIGHT_PRODUCTION_SERVER: "true"/);
  assert.match(step, /^        run: npm run test:e2e$/m);
  assert.doesNotMatch(step, /continue-on-error|\|\| true|--list|--pass-with-no-tests/);
}

test('general CI browser acceptance exercises the preceding production build', () => {
  assertProductionJob(workflow);
  assert.match(config, /PRODUCTION_SERVER \? `npx next start/);
  // These real preview journeys cannot be served from a production preview
  // bypass. They retain their separate, explicitly development-only server.
  assert.match(config, /command: `npx next dev --webpack --port \$\{REWARDS_PREVIEW_PORT\}`/);
  assert.match(config, /ACCQUI_NEXT_DIST_DIR: "\.next-rewards-preview"/);
});

test('a missing build or a dev-server downgrade is rejected by the CI contract', () => {
  assert.throws(() => assertProductionJob(workflow.replace('      - name: Build\n        run: npm run build', '')));
  assert.throws(() => assertProductionJob(workflow.replace('PLAYWRIGHT_PRODUCTION_SERVER: "true"', 'PLAYWRIGHT_PRODUCTION_SERVER: "false"')));
});

test('signed-out workspace refusal and private-shell assertions are retained', () => {
  assert.match(boundary, /request\.get\(path, \{ maxRedirects: 0 \}\)/);
  assert.match(boundary, /expect\(response\.status\(\)\)\.toBe\(307\)/);
  assert.match(boundary, /expect\(new URL\(response\.headers\(\)\.location, baseURL\)\.pathname\)\.toBe\("\/"\)/);
  assert.match(boundary, /not\.toContain\("rw-shell"\)/);
});
