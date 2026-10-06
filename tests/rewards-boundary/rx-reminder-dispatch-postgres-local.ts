// Reuse the accepted cache-only disposable launcher instead of rebuilding its
// Docker/cleanup logic. Substitute only this owned acceptance entry point/root.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const original = await readFile(new URL("./rewards-return-reminders-postgres-local.ts", import.meta.url), "utf8");
const root = fileURLToPath(new URL("../../", import.meta.url));
const expectedRoot = "const root = fileURLToPath(new URL('../../', import.meta.url));";
const expectedEntry = "'tests/rewards-boundary/rewards-return-reminders-postgres.integration.ts'";
if (!original.includes(expectedRoot) || !original.includes(expectedEntry)) throw new Error("Accepted local launcher interface changed.");
const code = original.replace(expectedRoot, `const root = ${JSON.stringify(root)};`)
  .replace(expectedEntry, "'tests/rewards-boundary/rx-reminder-dispatch-postgres.integration.ts'");
const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");
const script = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {
  cwd: root, stdio: "inherit", env: { PATH: "/usr/bin:/bin:/usr/local/bin", NODE_ENV: "test", TZ: "UTC" }, timeout: 180_000,
});
if (result.error || result.status !== 0) throw new Error("Local reminder dispatch acceptance failed.");
