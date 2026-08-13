// Vitest — unit tests for PURE domain logic only.
//
// SCOPE, stated honestly: this runner cannot and does not test RLS. Postgres
// policies are exercised by supabase/tests/0027_rls_checks.sql, which must be
// run against the database after 0027 is applied. Nothing here proves a policy.
//
// Playwright remains the end-to-end runner and is untouched; `include` below is
// scoped to tests/unit so the two never collide.

import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` is a BUILD-TIME guard: importing it from a client bundle
      // is meant to fail. Next resolves it from its own compiled copy; Vitest
      // has no such resolution, so a server-side module under test cannot even
      // be imported. Pointing it at Next's no-op does NOT weaken the guard —
      // the import stays in the source and still fails a client bundle. Same
      // alias, same reasoning, as vitest.integration.config.ts.
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
});
