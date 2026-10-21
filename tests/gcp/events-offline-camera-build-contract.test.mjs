import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const workflow = readFileSync(new URL('../../.github/workflows/playwright.yml', import.meta.url), 'utf8');
const config = readFileSync(new URL('../../playwright.config.ts', import.meta.url), 'utf8');
const browser = readFileSync(new URL('../e2e/website-events-archive.spec.ts', import.meta.url), 'utf8');
function archiveStep(source) {
  const step = source.match(/- name: Archived website, production build\n([\s\S]*?)(?=      - name: Service logs)/)?.[1];
  assert.ok(step, 'actual production archive acceptance is required');
  for (const flag of ['EVENTS_PREVIEW_ENABLED', 'EVENTS_SURFACE_ENABLED', 'EVENTS_MAIL_ENABLED']) assert.match(step, new RegExp(flag + ': "true"'));
  assert.match(step, /PLAYWRIGHT_PRODUCTION_SERVER: "true"/); assert.match(step, /^          npx next build --webpack$/m);
  assert.match(step, /^          npx playwright test website-events-archive\.spec\.ts --project=chromium$/m);
  assert.doesNotMatch(step, /continue-on-error|\|\| true|--list|--pass-with-no-tests/);
}
test('retained service PG tests precede real production archive acceptance', () => {
  assert.match(workflow, /Events service tests \(real PostgreSQL, restricted roles\)/); assert.match(workflow, /TEST_WORKER_DATABASE_URL:/); archiveStep(workflow);
  assert.match(config, /testIgnore: \["\*\*\/events-\*\.spec\.ts"\]/);
  assert.match(config, /testIgnore: \[\/rewards-preview/);
  for (const proof of ['request.fetch(path, { method, maxRedirects: 0 })', 'toBe(404)', 'toEqual([])', 'navigator.serviceWorker.register', 'indexedDB.open', '/_next/image-suffix', '.cm-footer']) assert.ok(browser.includes(proof), proof);
  assert.doesNotMatch(browser, /test\.skip|test\.fixme/);
});
test('missing archive assertions, build or bypasses remain detectable', () => {
  for (const missing of ['npx next build --webpack', 'npx playwright test website-events-archive.spec.ts --project=chromium', 'EVENTS_SURFACE_ENABLED: "true"']) assert.throws(() => archiveStep(workflow.replace(missing, 'omitted')));
});
