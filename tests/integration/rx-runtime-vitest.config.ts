// Explicit synthetic acceptance only. Never inherits the live Supabase runner.
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sourceRoot = process.env.RX_ACCEPTANCE_WEB_ROOT ?? root;
export default defineConfig({
  root,
  envDir: false,
  resolve: { alias: {
    "@": `${sourceRoot}/src`,
    "server-only": `${root}node_modules/next/dist/compiled/server-only/empty.js`,
  } },
  test: {
    include: ["tests/integration/rx-runtime-web.spec.ts"],
    setupFiles: ["tests/integration/rx-runtime-web-setup.ts"],
    environment: "node", fileParallelism: false,
    testTimeout: 5000, hookTimeout: 5000,
    cache: false,
  },
});
