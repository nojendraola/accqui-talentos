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

const signedOutScope = '\ntest.describe("Rewards Daily signed-out boundary", () => {';

function assertSignedOutBoundary(source) {
  assert.equal(source.split(signedOutScope).length, 2, 'exactly one signed-out workspace describe is required');
  const start = source.indexOf(signedOutScope) + signedOutScope.length;
  const end = source.indexOf('\n});', start);
  const nextTest = source.slice(start).search(/\ntest[.(]/);
  assert.ok(end >= start && (nextTest === -1 || end < start + nextTest),
    'signed-out workspace describe must close before another top-level test');
  source = source.slice(start, end);
  assert.match(source, /request\.get\(path, \{ maxRedirects: 0 \}\)/);
  assert.match(source, /expect\(response\.status\(\)\)\.toBe\(307\)/);
  assert.match(source, /const target = new URL\(response\.headers\(\)\.location, baseURL\)/);
  assert.match(source, /expect\(target\.origin\)\.toBe\(new URL\(baseURL!\)\.origin\)/);
  assert.match(source, /expect\(target\.pathname\)\.toBe\("\/auth\/signin"\)/);
  assert.match(source, /expect\(\[\.\.\.target\.searchParams\]\)\.toEqual\(\[\["next", path\]\]\)/);
  assert.match(source, /expect\(target\.hash\)\.toBe\(""\)/);
  assert.match(source, /not\.toContain\("rw-shell"\)/);
}

test('signed-out workspace refusal, exact local recovery and private-shell assertions are retained', () => {
  assertSignedOutBoundary(boundary);
});

test('missing, duplicate or unclosed signed-out workspace scopes are refused', () => {
  assert.throws(() => assertSignedOutBoundary(boundary.replace(signedOutScope, '')),
    /exactly one signed-out workspace describe/);
  assert.throws(() => assertSignedOutBoundary(boundary + signedOutScope + '\n});'),
    /exactly one signed-out workspace describe/);
  const start = boundary.indexOf(signedOutScope) + signedOutScope.length;
  const end = boundary.indexOf('\n});', start);
  assert.ok(end > start);
  assert.throws(() => assertSignedOutBoundary(boundary.slice(0, end) + boundary.slice(end + '\n});'.length)),
    /signed-out workspace describe must close before another top-level test/);
});

test('a lost refusal, external redirect, generic recovery or private-shell check is rejected', () => {
  for (const assertion of [
    'expect(response.status()).toBe(307);',
    'expect(target.origin).toBe(new URL(baseURL!).origin);',
    'expect(target.pathname).toBe("/auth/signin");',
    'expect([...target.searchParams]).toEqual([["next", path]]);',
    'expect(await response.text()).not.toContain("rw-shell");',
  ]) {
    assert.ok(boundary.includes(assertion));
    assert.throws(() => assertSignedOutBoundary(boundary.replace(assertion, '')));
  }
});
