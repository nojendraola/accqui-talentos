import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, isAbsolute } from 'node:path';
import { execFileSync } from 'node:child_process';
const source = resolve(import.meta.dirname, '../..');
const require = createRequire(`${source}/package.json`);
const { build } = await import(require.resolve('vite'));
const { chromium, expect } = require('@playwright/test');
const output = process.argv[2];
if (!output || !isAbsolute(output)) throw new Error('Supply an absolute output directory for local acceptance artifacts.');
await mkdir(output, { recursive: true });
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
const AxeBuilder = require('@axe-core/playwright').default;
const bundle = await build({ configFile: false, root: source, logLevel: 'error',
  resolve: { alias: { '@': `${source}/src` } },
  define: { 'process.env.NODE_ENV': JSON.stringify('test') },
  plugins: [{ name: 'local-component-harness', resolveId(id) { if (id === 'credit-harness' || id.endsWith('/credit-harness')) return '\0credit-harness'; }, load(id) { if (id === '\0credit-harness') return `import { createElement } from 'react'; import { createRoot } from 'react-dom/client'; import { CreditIntegrationPreview } from '${source}/src/components/rewards/credit-integration/CreditIntegrationPreview.tsx'; createRoot(document.getElementById('root')).render(createElement(CreditIntegrationPreview));`; } }],
  build: { write: false, minify: false, lib: { entry: 'credit-harness', formats: ['iife'], name: 'CreditHarness' } },
});
const assets = (Array.isArray(bundle) ? bundle : [bundle]).flatMap(item => item.output);
const script = assets.filter(item => item.type === 'chunk').map(item => item.code).join('\n');
const css = assets.filter(item => item.type === 'asset' && item.fileName.endsWith('.css')).map(item => item.source).join('\n');
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    let networkRequests = 0;
    await page.route('**/*', route => { networkRequests++; return route.abort(); });
    for (const scenario of ['ordinary', 'lost_confirmation']) {
      await page.setContent(`<html lang="en"><head><title>Local credit component acceptance</title><style>body{font-family:Arial,sans-serif;margin:16px}*{box-sizing:border-box}${css}</style></head><body><main id="root"></main></body></html>`);
      await page.addScriptTag({ content: script });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Price, reserve, confirm');
      await page.getByLabel('Local scenario').selectOption(scenario);
      await page.getByRole('button', { name: 'Request simulated preview', exact: true }).click();
      await expect(page.getByText('£18.00', { exact: true })).toBeVisible();
      await expect(page.getByText('Proposed discount, not yet earned')).toBeVisible();
      await page.getByRole('button', { name: 'Reserve simulated credit and allocation' }).click();
      await expect(page.getByLabel('Eligible subtotal (£)', { exact: true })).toBeDisabled();
      await page.getByRole('button', { name: 'Payment received — simulate staff confirmation' }).click();
      if (scenario === 'lost_confirmation') {
        await expect(page.getByRole('status')).toContainText('Payment outcome unknown');
        await expect(page.getByRole('alert')).toContainText('Do not take another payment, start a new purchase, or claim a saving.');
        await expect(page.getByRole('button', { name: 'Request simulated preview', exact: true })).toBeDisabled();
        await page.getByRole('button', { name: 'Recover original checkout status' }).click();
      }
      await expect(page.getByText('SIM-RECEIPT-1', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Simulate manager correction' }).click();
      await expect(page.getByText('SIM-RECEIPT-1', { exact: true })).toBeVisible();
      await expect(page.getByText(/Correction SIM-CORRECTION-1 restored/)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]); expect(networkRequests).toBe(0);
      const accessibility = await new AxeBuilder({ page }).include('main').analyze();
      expect(accessibility.violations).toEqual([]);
      await page.screenshot({ path: `${output}/partner-integration-${width}-${scenario}.png`, fullPage: true });
      results.push({ width, scenario, passed: true, networkRequests, accessibilityViolations: accessibility.violations.length });
    }
    await context.close();
  }
  await writeFile(`${output}/partner-browser-acceptance.json`, JSON.stringify({ sourceCommit, scope: 'Local component rendering with synthetic mock only; no Next route/auth acceptance or live API', results }, null, 2) + '\n');
  console.log(JSON.stringify({ passed: results.length, results }));
} finally { await browser.close(); }
