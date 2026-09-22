import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const configPath = resolve(root, "firebase.rewards-staging.json");

test("Rewards Firebase Hosting remains pinned to the staging Cloud Run service", async () => {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const hosting = config.hosting;

  assert.equal(hosting.site, "accqui-rewards-staging");
  assert.equal(hosting.public, "firebase-empty");
  assert.deepEqual(hosting.rewrites, [
    {
      source: "**",
      run: {
        serviceId: "accqui-web-rewards-staging",
        region: "europe-west2",
        pinTag: true,
      },
    },
  ]);
  assert.deepEqual(hosting.headers, [
    {
      source: "/_next/static/**",
      headers: [
        {
          key: "Cache-Control",
          value: "public, max-age=31536000, immutable",
        },
      ],
    },
  ]);

  const serialized = JSON.stringify(config);
  for (const forbidden of [
    "production",
    "accqui-rewards-production",
    "accqui-web-rewards-production",
    "rewards.accqui.com",
    "accqui.com",
  ]) {
    assert.doesNotMatch(serialized, new RegExp(forbidden.replaceAll(".", "\\.")));
  }
});

test("Rewards Firebase Hosting public directory contains no deployable assets", async () => {
  assert.deepEqual(await readdir(resolve(root, "firebase-empty")), [".gitkeep"]);
});
