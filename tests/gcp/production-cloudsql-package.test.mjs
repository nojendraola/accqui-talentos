import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildCloudSqlProductionBundle } from "../../scripts/gcp/production-cloudsql-package.mjs";

async function privateFile(path, value) {
  await writeFile(path, value, { mode: 0o600 });
  await chmod(path, 0o600);
}

test("bundle construction rejects duplicate identity projections and removes partial output", async () => {
  const directory = await mkdtemp(join(tmpdir(), "accqui-cloudsql-package-"));
  await chmod(directory, 0o700);
  const paths = {
    schemaPath: join(directory, "schema.sql"),
    deferredSchemaPath: join(directory, "deferred.sql"),
    dataPath: join(directory, "data.sql"),
    identitiesPath: join(directory, "identities.ndjson"),
    bucketsPath: join(directory, "buckets.ndjson"),
    outputPath: join(directory, "bundle.sql"),
  };
  const privateEmail = "fixture@example.invalid";
  await Promise.all([
    privateFile(paths.schemaPath, "CREATE TABLE public.fixture (id uuid);\n"),
    privateFile(paths.deferredSchemaPath, ""),
    privateFile(
      paths.dataPath,
      "INSERT INTO public.fixture VALUES ('00000000-0000-4000-8000-000000000001');\n",
    ),
    privateFile(
      paths.identitiesPath,
      [
        {
          localId: "00000000-0000-4000-8000-000000000001",
          email: privateEmail,
          disabled: false,
          createdAt: "1700000000000",
        },
        {
          localId: "00000000-0000-4000-8000-000000000002",
          email: privateEmail.toUpperCase(),
          disabled: false,
          createdAt: "1700000000000",
        },
      ].map((value) => JSON.stringify(value)).join("\n") + "\n",
    ),
    privateFile(
      paths.bucketsPath,
      `${JSON.stringify({
        id: "candidate-files",
        public: false,
        fileSizeLimit: 1024,
        allowedMimeTypes: ["application/pdf"],
      })}\n`,
    ),
  ]);

  await assert.rejects(
    buildCloudSqlProductionBundle(paths),
    (error) =>
      error.message === "sealed_identity_projection_duplicate" &&
      !error.message.includes(privateEmail),
  );
  const names = await readdir(directory);
  assert.equal(names.includes("bundle.sql"), false);
  assert.equal(names.includes("bundle.sql.partial"), false);
});
