import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/playwright.yml', import.meta.url), 'utf8');
const dockerfile = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
function cameraStep(source) {
  const step = source.match(/- name: Offline camera decoder, production build\n([\s\S]*?)(?=      - name: Service logs)/)?.[1];
  assert.ok(step, 'actual production-camera step is retained');
  assert.match(step, /PLAYWRIGHT_PRODUCTION_SERVER: "true"/);
  assert.match(step, /^          npx next build --webpack$/m);
  assert.match(step, /^          npx playwright test events-scanner-offline\.spec\.ts -g "first time the camera opens\|fails its check"$/m);
  assert.doesNotMatch(step, /continue-on-error|\|\| true|--list|--pass-with-no-tests/);
  return step;
}
test('camera acceptance uses the deployed Webpack compiler without removing the production build or offline assertions', () => {
  cameraStep(workflow);
  assert.match(dockerfile, /^RUN npm run build -- --webpack$/m);
});
test('compiler mismatch and omitted offline assertions remain detectable', () => {
  assert.throws(() => cameraStep(workflow.replace('npx next build --webpack', 'npx next build')));
  assert.throws(() => cameraStep(workflow.replace('npx playwright test events-scanner-offline.spec.ts -g', 'npx playwright test unrelated.spec.ts -g')));
});
