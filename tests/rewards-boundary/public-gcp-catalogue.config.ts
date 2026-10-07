import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import base from "../../vitest.rewards.config";

// This alias is confined to tests. Runtime imports retain the parent contract.
// The ordinary Rewards config can be used once CatalogueRefresh is integrated.
// Focused command: vitest run --config tests/rewards-boundary/public-gcp-catalogue.config.ts
// Whole-app types/build require the parent's extended PublicCatalogue types and
// publicPartnerHref. Existing static-showcase and synchronous metadata/sitemap
// tests need integration updates; this slice owns only the new boundary tests.
export default defineConfig({
  ...base,
  resolve: { ...base.resolve, alias: {
    "@/components/rewards/CatalogueRefresh": fileURLToPath(new URL("./public-gcp-catalogue-refresh-fixture.ts", import.meta.url)),
    ...base.resolve?.alias,
  } },
  test: { ...base.test, include: ["tests/rewards-boundary/public-gcp-catalogue-*.test.ts"] },
});
