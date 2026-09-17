#!/usr/bin/env node

/**
 * Build an isolated Cloud SQL rehearsal bundle from sealed Supabase exports.
 *
 * Password hashes and provider subjects stay in Identity Platform; Cloud SQL
 * receives only the stable UID identity projection used by relational foreign
 * keys. Supabase sessions and refresh tokens are intentionally unsupported.
 */

import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    schema: { type: "string" },
    data: { type: "string" },
    identities: { type: "string" },
    buckets: { type: "string" },
    output: { type: "string" },
  },
});

for (const name of ["schema", "data", "identities", "buckets", "output"]) {
  if (!values[name]) throw new Error(`Missing required --${name} path.`);
}

function parseNdjson(content) {
  return content.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

const [sourceSchema, sourceData, identityText, bucketText] = await Promise.all([
  readFile(values.schema, "utf8"),
  readFile(values.data, "utf8"),
  readFile(values.identities, "utf8"),
  readFile(values.buckets, "utf8"),
]);

const identities = parseNdjson(identityText);
const buckets = parseNdjson(bucketText);
if (identities.length === 0) throw new Error("Identity projection is empty.");

let transformedSchema = sourceSchema
  .replaceAll('"auth"."users"', '"app_identity"."users"')
  .replaceAll("auth.users", "app_identity.users");

const deferredStatements = [];
transformedSchema = transformedSchema
  .replace(/^CREATE OR REPLACE TRIGGER [^\n]+;\n/gm, (statement) => {
    deferredStatements.push(statement.trim());
    return "";
  })
  .replace(
    /^ALTER TABLE ONLY "public"\."[^"]+"\n\s+ADD CONSTRAINT "[^"]+" FOREIGN KEY [^\n]+;\n/gm,
    (statement) => {
      deferredStatements.push(statement.trim());
      return "";
    },
  );

const transformedData = sourceData
  .replace(/^SET session_replication_role = replica;\n/gm, "");

const identityValues = identities.map((identity) => {
  const createdAt = new Date(Number(identity.createdAt)).toISOString();
  const status = identity.disabled ? "DISABLED" : "ACTIVE";
  return `(${sqlLiteral(identity.localId)}::uuid, ${sqlLiteral(identity.email)}, ${sqlLiteral(status)}, ${sqlLiteral(createdAt)}::timestamptz, ${sqlLiteral(createdAt)}::timestamptz)`;
}).join(",\n");

const bucketValues = buckets.map((bucket) => {
  const allowedMimeTypes = bucket.allowedMimeTypes
    ? `ARRAY[${bucket.allowedMimeTypes.map(sqlLiteral).join(", ")}]::text[]`
    : "NULL";
  return `(${sqlLiteral(bucket.id)}, ${bucket.public ? "true" : "false"}, ${bucket.fileSizeLimit ?? "NULL"}, ${allowedMimeTypes})`;
}).join(",\n");

const prelude = String.raw`\set ON_ERROR_STOP on
BEGIN;

DO $roles$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;

DO $roles$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;

DO $roles$
BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS app_identity;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS storage;

CREATE TABLE IF NOT EXISTS app_identity.users (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  status text NOT NULL CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS app_identity_users_email_normalised_idx
  ON app_identity.users (lower(email));

CREATE OR REPLACE FUNCTION app_identity.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT nullif(current_setting('app.current_user_id', true), '')::uuid
$function$;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT app_identity.current_user_id()
$function$;

CREATE OR REPLACE FUNCTION auth.jwt()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT coalesce(
    nullif(current_setting('app.current_user_claims', true), '')::jsonb,
    '{}'::jsonb
  )
$function$;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id text PRIMARY KEY,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
`;

const projection = `
INSERT INTO app_identity.users (id, email, status, created_at, updated_at)
VALUES
${identityValues}
ON CONFLICT (id) DO UPDATE SET
  email = excluded.email,
  status = excluded.status,
  updated_at = excluded.updated_at;

INSERT INTO storage.buckets (id, public, file_size_limit, allowed_mime_types)
VALUES
${bucketValues}
ON CONFLICT (id) DO UPDATE SET
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
`;

const deferredSchema = deferredStatements.join("\n\n");

const postlude = String.raw`
${deferredSchema}

CREATE SCHEMA IF NOT EXISTS migration_control;
CREATE TABLE IF NOT EXISTS migration_control.rehearsals (
  id text PRIMARY KEY,
  source_project text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  identity_count integer NOT NULL,
  storage_object_count integer NOT NULL,
  notes text NOT NULL
);

INSERT INTO migration_control.rehearsals (
  id, source_project, identity_count, storage_object_count, notes
) VALUES (
  '2026-09-17-initial',
  'kslhjgbvivxtgbeikpsr',
  ${identities.length},
  261,
  'Isolated staging rehearsal; no Rewards ledger, sessions or refresh tokens.'
) ON CONFLICT (id) DO NOTHING;

COMMIT;
`;

await writeFile(
  values.output,
  [prelude, transformedSchema, projection, transformedData, postlude].join("\n"),
  { mode: 0o600 },
);

console.log(JSON.stringify({
  ok: true,
  identities: identities.length,
  buckets: buckets.length,
  deferredStatements: deferredStatements.length,
  output: values.output,
}));
