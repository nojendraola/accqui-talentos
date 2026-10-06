// Separate process so the acceptance driver can enforce its 60s bound.
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sourceRoot = process.env.RX_ACCEPTANCE_WEB_ROOT ?? root;
const ts = createRequire(join(root, 'package.json'))('typescript');
const config = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const options = { ...parsed.options, paths: { '@/*': [`${sourceRoot}/src/*`] }, noEmit: true, incremental: false };
const host = ts.createCompilerHost(options);
// Read-only source roots need no node_modules link. Preserve normal resolution,
// then resolve missing bare imports against the harness's permitted real cache.
host.resolveModuleNames = (names, containingFile) => names.map(name => {
  const normal = ts.resolveModuleName(name, containingFile, options, host).resolvedModule;
  if (normal || name.startsWith('.') || name.startsWith('/')) return normal;
  return ts.resolveModuleName(name, join(root, 'tests/integration/rx-runtime-cache-resolution.ts'), options, host).resolvedModule;
});
const program = ts.createProgram(['tests/integration/rx-runtime-web.spec.ts',
  'tests/integration/rx-runtime-web-setup.ts', 'tests/integration/rx-runtime-vitest.config.ts'].map(path => join(root, path)),
options, host);
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => root, getCanonicalFileName: path => path, getNewLine: () => '\n',
  }));
  throw new Error('Scoped acceptance TypeScript failed');
}
console.log('Scoped acceptance TypeScript: passed');
