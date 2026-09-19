import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  SQL_TRANSFORM_POLICY_VERSION,
  transformSupabaseDataDump,
  transformSupabaseSchemaDump,
} from "../../scripts/gcp/production-sql-transform.mjs";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

async function privateWorkspace() {
  const directory = await mkdtemp(join(tmpdir(), "accqui-sql-transform-"));
  await chmod(directory, 0o700);
  return directory;
}

async function privateFile(path, content) {
  await writeFile(path, content, { mode: 0o600 });
  await chmod(path, 0o600);
}

test("schema transform removes provider privilege state and preserves application semantics", async () => {
  const directory = await privateWorkspace();
  const inputPath = join(directory, "input-schema.sql");
  await privateFile(
    inputPath,
    await readFile(join(FIXTURES, "supabase-direct-schema.sql"), "utf8"),
  );
  const outputPath = join(directory, "schema.sql");
  const deferredPath = join(directory, "deferred.sql");

  const report = await transformSupabaseSchemaDump({
    inputPath,
    outputPath,
    deferredPath,
  });
  const [schema, deferred] = await Promise.all([
    readFile(outputPath, "utf8"),
    readFile(deferredPath, "utf8"),
  ]);

  assert.match(schema, /CREATE EXTENSION IF NOT EXISTS "pgcrypto"/);
  assert.match(schema, /CREATE TABLE "public"\."profiles"/);
  assert.match(schema, /CREATE POLICY "profiles_read_own"/);
  assert.match(schema, /ENABLE ROW LEVEL SECURITY/);
  assert.match(schema, /FORCE ROW LEVEL SECURITY/);
  assert.match(schema, /SECURITY DEFINER/);
  assert.match(schema, /RETURN 'app_identity\.users is rewritten/);
  assert.doesNotMatch(schema, /CREATE EXTENSION IF NOT EXISTS pg_net/i);
  assert.doesNotMatch(schema, /OWNER TO postgres/i);
  assert.doesNotMatch(schema, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres/i);
  assert.doesNotMatch(schema, /GRANT authenticated TO postgres/i);
  assert.doesNotMatch(schema, /EVENT TRIGGER issue_pg_net_access/i);
  assert.match(deferred, /REFERENCES "app_identity"\."users"/);
  assert.match(deferred, /CREATE TRIGGER "profiles_fixture_trigger"/);
  assert.equal(report.statements.deferred, 2);
  assert.ok(report.statements.stripped >= 7);
  assert.match(report.input.sha256, /^[a-f0-9]{64}$/);
  assert.match(report.output.sha256, /^[a-f0-9]{64}$/);
  assert.match(report.deferred.sha256, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(report), /profiles|fixture_function|postgres/i);
});

test("data transform accepts only insert snapshots and strips role bypass", async () => {
  const directory = await privateWorkspace();
  const inputPath = join(directory, "input-data.sql");
  await privateFile(
    inputPath,
    await readFile(join(FIXTURES, "supabase-direct-data.sql"), "utf8"),
  );
  const outputPath = join(directory, "data.sql");

  const report = await transformSupabaseDataDump({ inputPath, outputPath });
  const data = await readFile(outputPath, "utf8");

  assert.match(data, /INSERT INTO "public"\."profiles"/);
  assert.match(data, /SELECT pg_catalog\.setval/);
  assert.doesNotMatch(data, /session_replication_role/i);
  assert.doesNotMatch(data, /row_security/i);
  assert.doesNotMatch(data, /\\restrict/i);
  assert.equal(report.stripped.replicationRole, 1);
  assert.equal(report.stripped.rowSecurityBypass, 1);
  assert.equal(report.stripped.pgDumpGuard, 2);
});

test("unknown privileged schema statements fail closed without disclosing statement content", async () => {
  const directory = await privateWorkspace();
  const inputPath = join(directory, "unsafe.sql");
  const outputPath = join(directory, "output.sql");
  const deferredPath = join(directory, "deferred.sql");
  const secret = "postgresql://private-user:private-password@example.invalid/db";
  await privateFile(
    inputPath,
    `CREATE SUBSCRIPTION private_feed CONNECTION '${secret}' PUBLICATION private_publication;\n`,
  );

  await assert.rejects(
    transformSupabaseSchemaDump({ inputPath, outputPath, deferredPath }),
    (error) =>
      error.message === "unsupported_privileged_statement" &&
      !error.message.includes(secret) &&
      !error.message.includes("private_feed"),
  );
  assert.deepEqual(await readdir(directory), ["unsafe.sql"]);
});

test("removed platform extensions fail closed when application code still depends on them", async () => {
  const directory = await privateWorkspace();
  const inputPath = join(directory, "dependency.sql");
  const outputPath = join(directory, "output.sql");
  const deferredPath = join(directory, "deferred.sql");
  await privateFile(
    inputPath,
    `CREATE EXTENSION pg_net;\nCREATE FUNCTION public.call_provider() RETURNS void LANGUAGE sql AS $$ SELECT net.http_post(url := 'https://example.invalid') $$;\n`,
  );

  await assert.rejects(
    transformSupabaseSchemaDump({ inputPath, outputPath, deferredPath }),
    /unsupported_extension_dependency/,
  );
  assert.deepEqual(await readdir(directory), ["dependency.sql"]);
});

test("malformed and mutation-bearing data dumps are rejected", async () => {
  const directory = await privateWorkspace();
  const incomplete = join(directory, "incomplete.sql");
  const mutation = join(directory, "mutation.sql");
  await privateFile(incomplete, "INSERT INTO public.rows VALUES ('unterminated');\n/*");
  await privateFile(mutation, "DELETE FROM public.rows;\n");

  await assert.rejects(
    transformSupabaseDataDump({
      inputPath: incomplete,
      outputPath: join(directory, "incomplete-output.sql"),
    }),
    /sql_statement_incomplete/,
  );
  await assert.rejects(
    transformSupabaseDataDump({
      inputPath: mutation,
      outputPath: join(directory, "mutation-output.sql"),
    }),
    /unsupported_privileged_statement/,
  );
});

test("unrecognised session settings are rejected without echoing their values", async () => {
  const directory = await privateWorkspace();
  const inputPath = join(directory, "setting.sql");
  const secret = "private-preload-value";
  await privateFile(
    inputPath,
    `SET shared_preload_libraries = '${secret}';\n`,
  );

  await assert.rejects(
    transformSupabaseDataDump({
      inputPath,
      outputPath: join(directory, "setting-output.sql"),
    }),
    (error) =>
      error.message === "unsupported_session_setting" &&
      !error.message.includes(secret),
  );
});

test("transform policy is explicit and versioned", () => {
  assert.equal(
    SQL_TRANSFORM_POLICY_VERSION,
    "accqui-supabase-cloudsql-transform-v1",
  );
});

test("SQL token boundaries remain safe across input stream chunks", async () => {
  const directory = await privateWorkspace();
  const inputPath = join(directory, "chunked.sql");
  const outputPath = join(directory, "chunked-output.sql");
  const deferredPath = join(directory, "chunked-deferred.sql");
  await privateFile(
    inputPath,
    `${" ".repeat(65_535)}-- boundary comment\nCREATE TABLE public.chunk_safe (id bigint);\n`,
  );

  await transformSupabaseSchemaDump({ inputPath, outputPath, deferredPath });
  const output = await readFile(outputPath, "utf8");
  assert.match(output, /-- boundary comment/);
  assert.match(output, /CREATE TABLE public\.chunk_safe/);
});
