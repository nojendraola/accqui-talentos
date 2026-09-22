// Vitest — the email storage path against LOCAL backing data.
//
// Separate config, like vitest.integration.config.ts, and never part of
// `npm run test:unit`: it needs a running local Supabase data stub and a local
// PostgreSQL database. It touches no hosted project and needs no production
// credential.
//
// Prerequisites (see docs/architecture/events-ticket-email-e2e-plan.md):
//   scripts/local-supabase-data-stub.mjs running on 127.0.0.1:8340,
//   backed by the local database `accqui_email_local`.
//
// Run:  npx vitest run --config vitest.mail-local.config.ts

import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    include: ["tests/mail-local/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
});
