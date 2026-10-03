import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const require = createRequire(new URL('../../package.json', import.meta.url));
const pluginRequire = createRequire(require.resolve('@next/eslint-plugin-next/package.json'));
const { getRootDirs } = pluginRequire('./dist/utils/get-root-dirs.js');

test('lint-only glob substitution stays exactly pinned without a framework downgrade', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const packageInfo = pluginRequire('fast-glob/package.json');
  assert.equal(manifest.dependencies.next, '16.3.8');
  assert.equal(manifest.devDependencies['eslint-config-next'], '16.3.8');
  assert.deepEqual(manifest.overrides['@next/eslint-plugin-next'], { 'fast-glob': 'npm:tinyglobby@0.2.17' });
  assert.equal(packageInfo.name, 'tinyglobby');
  assert.equal(packageInfo.version, '0.2.17');
  assert.equal(typeof pluginRequire('fast-glob').globSync, 'function');
});

test('the unchanged actual Next lint plugin uses its cwd when no root override exists', () => {
  assert.deepEqual(getRootDirs({ cwd: '/synthetic/next-app', settings: {} }), ['/synthetic/next-app']);
});

test('actual Next lint glob discovery preserves directory-only and multiple-root behaviour', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'accqui-next-lint-glob-'));
  try {
    mkdirSync(join(fixture, 'apps', 'rewards'), { recursive: true });
    mkdirSync(join(fixture, 'apps', 'careers'), { recursive: true });
    const expected = [join(fixture, 'apps', 'careers'), join(fixture, 'apps', 'rewards')].sort();
    const context = rootDir => ({ cwd: fixture, settings: { next: { rootDir } } });
    // Next joins these paths before filesystem lookups; the adapter may return
    // cwd-relative paths with trailing slashes, but must find identical roots.
    const roots = rootDir => getRootDirs(context(rootDir)).map(path => resolve(path)).sort();
    assert.deepEqual(roots(join(fixture, 'apps', '*')), expected);
    assert.deepEqual(roots([join(fixture, 'apps', 'rewards'), join(fixture, 'apps', 'careers')]), expected);
    assert.deepEqual(getRootDirs(context(join(fixture, 'missing', '*'))), []);
    assert.deepEqual(roots(join(fixture, 'apps', '*').replaceAll('/', '\\')), expected);
  } finally {
    // Exact task-owned synthetic fixture, never an application/workspace root.
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('the vulnerable braces dependency is absent rather than suppressed from auditing', () => {
  const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
  for (const [path, pkg] of Object.entries(lock.packages)) {
    assert.ok(!/(?:^|\/)node_modules\/(?:braces|micromatch)$/.test(path), path);
    assert.ok(!Object.hasOwn(pkg.dependencies ?? {}, 'braces'), path);
  }
  const workflow = readFileSync(new URL('../../.github/workflows/playwright.yml', import.meta.url), 'utf8');
  assert.match(workflow, /^\s+npm audit\s*$/m);
  assert.doesNotMatch(workflow, /audit-level|omit=dev|audit.*\|\|.*true/);
});
