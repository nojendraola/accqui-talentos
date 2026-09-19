#!/usr/bin/env node

/** Build the Cloud SQL import bundle from already-sanitized, sealed inputs. */

import { createReadStream, createWriteStream } from "node:fs";
import { chmod, lstat, rename, rm } from "node:fs/promises";
import { once } from "node:events";
import { createInterface } from "node:readline";

async function writeChunk(stream, value) {
  if (!stream.write(value)) await once(stream, "drain");
}

async function abortWriter(stream) {
  if (stream.closed) return;
  await new Promise((resolve) => {
    const finish = () => resolve();
    stream.once("close", finish);
    stream.once("error", finish);
    stream.destroy();
  });
}

async function requirePrivateRegularFile(path) {
  const details = await lstat(path);
  if (
    !details.isFile() ||
    details.isSymbolicLink() ||
    (details.mode & 0o077) !== 0
  ) {
    throw new Error("unsafe_bundle_input");
  }
}

async function requireAbsent(path) {
  try {
    await lstat(path);
    throw new Error("bundle_output_exists");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

function uuid(value) {
  return typeof value === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}

async function forEachNdjson(path, visitor, emptyCode) {
  const lines = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  let count = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error("sealed_projection_invalid");
    }
    await visitor(value, count);
    count += 1;
  }
  if (count === 0) throw new Error(emptyCode);
  return count;
}

async function appendFile(stream, path) {
  for await (const chunk of createReadStream(path)) await writeChunk(stream, chunk);
  await writeChunk(stream, "\n");
}

const PRELUDE = String.raw`\set ON_ERROR_STOP on
BEGIN;

DO $required_roles$
DECLARE
  required_role text;
BEGIN
  FOREACH required_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = required_role) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'required compatibility role is absent';
    END IF;
  END LOOP;
END
$required_roles$;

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

const POSTLUDE = String.raw`
CREATE SCHEMA IF NOT EXISTS migration_control;
CREATE TABLE IF NOT EXISTS migration_control.rehearsals (
  id text PRIMARY KEY,
  source_project text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  identity_count integer NOT NULL,
  storage_object_count integer NOT NULL,
  notes text NOT NULL
);

COMMIT;
`;

async function writeIdentityProjection(stream, identitiesPath) {
  const seenIds = new Set();
  const seenEmails = new Set();
  await writeChunk(
    stream,
    "\nINSERT INTO app_identity.users (id, email, status, created_at, updated_at) VALUES\n",
  );
  const count = await forEachNdjson(
    identitiesPath,
    async (identity, index) => {
      const createdAt = new Date(Number(identity?.createdAt));
      const normalisedEmail =
        typeof identity?.email === "string"
          ? identity.email.trim().toLowerCase()
          : "";
      if (
        !uuid(identity?.localId) ||
        typeof identity?.email !== "string" ||
        identity.email.length === 0 ||
        identity.email.length > 320 ||
        identity.email !== identity.email.trim() ||
        /[\u0000-\u001f\u007f]/.test(identity.email) ||
        !normalisedEmail.includes("@") ||
        !["string", "number"].includes(typeof identity?.createdAt) ||
        Number(identity.createdAt) <= 0 ||
        Number.isNaN(createdAt.valueOf()) ||
        typeof identity?.disabled !== "boolean"
      ) {
        throw new Error("sealed_identity_projection_invalid");
      }
      if (
        seenIds.has(identity.localId) ||
        seenEmails.has(normalisedEmail)
      ) {
        throw new Error("sealed_identity_projection_duplicate");
      }
      seenIds.add(identity.localId);
      seenEmails.add(normalisedEmail);
      const status = identity.disabled ? "DISABLED" : "ACTIVE";
      const row = `(${sqlLiteral(identity.localId)}::uuid, ${sqlLiteral(identity.email)}, ${sqlLiteral(status)}, ${sqlLiteral(createdAt.toISOString())}::timestamptz, ${sqlLiteral(createdAt.toISOString())}::timestamptz)`;
      await writeChunk(stream, `${index === 0 ? "" : ",\n"}${row}`);
    },
    "sealed_identity_projection_empty",
  );
  await writeChunk(
    stream,
    "\nON CONFLICT (id) DO UPDATE SET email = excluded.email, status = excluded.status, updated_at = excluded.updated_at;\n",
  );
  return count;
}

async function writeBucketProjection(stream, bucketsPath) {
  const seenBuckets = new Set();
  await writeChunk(
    stream,
    "\nINSERT INTO storage.buckets (id, public, file_size_limit, allowed_mime_types) VALUES\n",
  );
  const count = await forEachNdjson(
    bucketsPath,
    async (bucket, index) => {
      if (
        typeof bucket?.id !== "string" ||
        !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(bucket.id) ||
        typeof bucket?.public !== "boolean" ||
        (bucket.fileSizeLimit !== null &&
          bucket.fileSizeLimit !== undefined &&
          (!Number.isSafeInteger(bucket.fileSizeLimit) || bucket.fileSizeLimit < 0)) ||
        (bucket.allowedMimeTypes !== null &&
          bucket.allowedMimeTypes !== undefined &&
          (!Array.isArray(bucket.allowedMimeTypes) ||
            bucket.allowedMimeTypes.some(
              (mime) => typeof mime !== "string" || mime.length > 255,
            )))
      ) {
        throw new Error("sealed_bucket_projection_invalid");
      }
      if (seenBuckets.has(bucket.id)) {
        throw new Error("sealed_bucket_projection_duplicate");
      }
      seenBuckets.add(bucket.id);
      const mimeTypes = Array.isArray(bucket.allowedMimeTypes)
        ? `ARRAY[${bucket.allowedMimeTypes.map(sqlLiteral).join(", ")}]::text[]`
        : "NULL";
      const row = `(${sqlLiteral(bucket.id)}, ${bucket.public ? "true" : "false"}, ${bucket.fileSizeLimit ?? "NULL"}, ${mimeTypes})`;
      await writeChunk(stream, `${index === 0 ? "" : ",\n"}${row}`);
    },
    "sealed_bucket_projection_empty",
  );
  await writeChunk(
    stream,
    "\nON CONFLICT (id) DO UPDATE SET public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;\n",
  );
  return count;
}

export async function buildCloudSqlProductionBundle({
  schemaPath,
  deferredSchemaPath,
  dataPath,
  identitiesPath,
  bucketsPath,
  outputPath,
}) {
  await Promise.all([
    requirePrivateRegularFile(schemaPath),
    requirePrivateRegularFile(deferredSchemaPath),
    requirePrivateRegularFile(dataPath),
    requirePrivateRegularFile(identitiesPath),
    requirePrivateRegularFile(bucketsPath),
    requireAbsent(outputPath),
  ]);
  const partialPath = `${outputPath}.partial`;
  await requireAbsent(partialPath);
  const output = createWriteStream(partialPath, { mode: 0o600, flags: "wx" });
  try {
    await writeChunk(output, PRELUDE);
    await appendFile(output, schemaPath);
    const identities = await writeIdentityProjection(output, identitiesPath);
    const buckets = await writeBucketProjection(output, bucketsPath);
    await appendFile(output, dataPath);
    await appendFile(output, deferredSchemaPath);
    await writeChunk(output, POSTLUDE);
    output.end();
    await once(output, "close");
    await chmod(partialPath, 0o600);
    await rename(partialPath, outputPath);
    return { identities, buckets };
  } catch (error) {
    await abortWriter(output);
    await rm(partialPath, { force: true });
    throw error;
  }
}
