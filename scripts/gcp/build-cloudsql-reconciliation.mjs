#!/usr/bin/env node

/** Build a non-PII, exact-count reconciliation gate for a Cloud SQL rehearsal. */

import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    counts: { type: "string" },
    output: { type: "string" },
    database: { type: "string" },
  },
});

if (!values.counts || !values.output || !values.database) {
  throw new Error("Usage: --counts counts.ndjson --database target --output reconcile.sql");
}

const counts = (await readFile(values.counts, "utf8"))
  .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
if (counts.length === 0) throw new Error("Source table-count manifest is empty.");

function identifier(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

const tableChecks = counts.map(({ table, rows }) => `
INSERT INTO migration_control.table_reconciliation (table_name, source_rows, target_rows)
SELECT ${literal(table)}, ${Number(rows)}, count(*) FROM public.${identifier(table)};
`).join("\n");

const sql = String.raw`\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA IF NOT EXISTS migration_control;
CREATE TABLE IF NOT EXISTS migration_control.table_reconciliation (
  table_name text PRIMARY KEY,
  source_rows bigint NOT NULL,
  target_rows bigint NOT NULL,
  matched boolean GENERATED ALWAYS AS (source_rows = target_rows) STORED
);
TRUNCATE migration_control.table_reconciliation;

${tableChecks}

CREATE TABLE IF NOT EXISTS migration_control.summary_reconciliation (
  metric text PRIMARY KEY,
  expected bigint NOT NULL,
  actual bigint NOT NULL,
  matched boolean GENERATED ALWAYS AS (expected = actual) STORED
);
TRUNCATE migration_control.summary_reconciliation;

INSERT INTO migration_control.summary_reconciliation (metric, expected, actual)
VALUES
  ('public_tables', ${counts.length}, (
    SELECT count(*) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  )),
  ('public_functions', 37, (
    SELECT count(*) FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  )),
  ('public_non_internal_triggers', 45, (
    SELECT count(*) FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal
  )),
  ('public_policies', 81, (
    SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
  )),
  ('identity_projection', 302, (
    SELECT count(*) FROM app_identity.users
  )),
  ('storage_bucket_metadata', 9, (
    SELECT count(*) FROM storage.buckets
  )),
  ('validated_foreign_keys', 129, (
    SELECT count(*) FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND con.contype = 'f' AND con.convalidated
  )),
  ('identity_foreign_keys', 28, (
    SELECT count(*) FROM pg_constraint con
    JOIN pg_class referenced ON referenced.oid = con.confrelid
    JOIN pg_namespace referenced_namespace ON referenced_namespace.oid = referenced.relnamespace
    WHERE con.contype = 'f'
      AND referenced_namespace.nspname = 'app_identity'
      AND referenced.relname = 'users'
  ));

DO $reconcile$
BEGIN
  IF current_database() <> ${literal(values.database)} THEN
    RAISE EXCEPTION 'Reconciliation is running against the wrong database.';
  END IF;
  IF EXISTS (SELECT 1 FROM migration_control.table_reconciliation WHERE NOT matched) THEN
    RAISE EXCEPTION 'One or more public table row counts do not match.';
  END IF;
  IF EXISTS (SELECT 1 FROM migration_control.summary_reconciliation WHERE NOT matched) THEN
    RAISE EXCEPTION 'One or more schema summary metrics do not match.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class referenced ON referenced.oid = con.confrelid
    JOIN pg_namespace referenced_namespace ON referenced_namespace.oid = referenced.relnamespace
    WHERE con.contype = 'f'
      AND referenced_namespace.nspname = 'auth'
      AND referenced.relname = 'users'
  ) THEN
    RAISE EXCEPTION 'A Supabase auth.users foreign key remains.';
  END IF;
END
$reconcile$;

COMMIT;
`;

await writeFile(values.output, sql, { mode: 0o600 });
console.log(JSON.stringify({ ok: true, tables: counts.length, output: values.output }));
