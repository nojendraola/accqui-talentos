// Vitest — REAL integration against live Supabase + Storage.
//
// Deliberately a SEPARATE config from vitest.config.ts. The unit runner covers
// pure logic and must stay fast and side-effect free; this one creates real
// database rows and real Storage objects, and cleans them up in `finally`.
//
// Run explicitly:  npx vitest run --config vitest.integration.config.ts
// It is never part of `npm run test:unit`.
//
// Prerequisites: .env.local with NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY, at least two auth users, and migration 0032
// present in the schema for the duration of the run.

import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    // Real network + storage round-trips; the default 5s is far too tight.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // One file at a time: these share fixtures and a cleanup contract.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` is a build-time guard: importing it from a client bundle is
      // meant to fail. Next resolves it from its own compiled copy, but Vitest has
      // no such resolution, so the real modules under test cannot even be
      // imported. Point it at Next's own no-op build. This does NOT weaken the
      // guard — the import stays in the source and still fails a client bundle;
      // it only lets the server-side test runner load a server-side module.
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
});
