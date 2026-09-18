#!/usr/bin/env node

/**
 * Produce a non-PII Supabase inventory through the Management API's read-only
 * SQL endpoint. The report intentionally excludes emails, user IDs, object
 * paths, password hashes, tokens and row contents.
 *
 * Usage:
 *   SUPABASE_ACCESS_TOKEN=... node scripts/gcp/supabase-readonly-inventory.mjs \
 *     --project-ref <project-ref>
 *
 * Or keep the token out of process listings:
 *   node scripts/gcp/supabase-readonly-inventory.mjs \
 *     --project-ref <project-ref> \
 *     --token-file /secure/path/to/access-token
 */

import { readFile } from "node:fs/promises";

const QUERIES = {
  database: `
    select
      current_setting('server_version') as postgres_version,
      pg_database_size(current_database())::bigint as database_bytes;
  `,
  schemaSummary: `
    select
      n.nspname as schema_name,
      count(*) filter (where c.relkind in ('r', 'p'))::bigint as tables,
      count(*) filter (where c.relkind = 'v')::bigint as views,
      count(*) filter (where c.relkind = 'm')::bigint as materialized_views,
      count(*) filter (where c.relkind = 'S')::bigint as sequences,
      coalesce(sum(pg_total_relation_size(c.oid))
        filter (where c.relkind in ('r', 'p')), 0)::bigint as relation_bytes
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'auth', 'storage')
    group by n.nspname
    order by n.nspname;
  `,
  publicTableEstimates: `
    select
      c.relname as table_name,
      greatest(c.reltuples, 0)::bigint as estimated_rows,
      pg_total_relation_size(c.oid)::bigint as total_bytes
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
    order by c.relname;
  `,
  authSummary: `
    select jsonb_build_object(
      'users', (select count(*)::bigint from auth.users),
      'identities', (select count(*)::bigint from auth.identities),
      'sessions', (select count(*)::bigint from auth.sessions),
      'refresh_tokens', (select count(*)::bigint from auth.refresh_tokens),
      'deleted_users', (
        select count(*) filter (where deleted_at is not null)::bigint
        from auth.users
      ),
      'missing_email', (
        select count(*) filter (where email is null or btrim(email) = '')::bigint
        from auth.users
      ),
      'normalised_duplicate_email_excess', (
        select count(*) - count(distinct lower(btrim(email)))
        from auth.users
      )
    ) as summary;
  `,
  identityProviderCombinations: `
    with provider_sets as (
      select
        u.id,
        u.encrypted_password is not null
          and u.encrypted_password <> '' as has_password,
        coalesce(string_agg(distinct i.provider, ',' order by i.provider), '')
          as providers
      from auth.users u
      left join auth.identities i on i.user_id = u.id
      group by u.id, u.encrypted_password
    )
    select providers, has_password, count(*)::bigint as users
    from provider_sets
    group by providers, has_password
    order by providers, has_password;
  `,
  passwordHashCompatibility: `
    select
      case
        when encrypted_password is null or encrypted_password = '' then 'none'
        when encrypted_password like '$2a$%' then 'bcrypt_2a'
        when encrypted_password like '$2b$%' then 'bcrypt_2b'
        when encrypted_password like '$2y$%' then 'bcrypt_2y'
        else 'other'
      end as hash_family,
      case
        when encrypted_password like '$2_$%'
          then split_part(encrypted_password, '$', 3)
        else null
      end as cost,
      count(*)::bigint as users
    from auth.users
    group by 1, 2
    order by 1, 2;
  `,
  mfaSummary: `
    select factor_type::text, status::text, count(*)::bigint as factors
    from auth.mfa_factors
    group by factor_type, status
    order by factor_type, status;
  `,
  securitySummary: `
    select jsonb_build_object(
      'public_tables', count(*)::bigint,
      'rls_enabled', count(*) filter (where c.relrowsecurity)::bigint,
      'rls_forced', count(*) filter (where c.relforcerowsecurity)::bigint,
      'policies', (
        select count(*)::bigint from pg_policies where schemaname = 'public'
      ),
      'functions', (
        select count(*)::bigint
        from pg_proc p
        join pg_namespace pn on pn.oid = p.pronamespace
        where pn.nspname = 'public'
      ),
      'security_definer_functions', (
        select count(*) filter (where p.prosecdef)::bigint
        from pg_proc p
        join pg_namespace pn on pn.oid = p.pronamespace
        where pn.nspname = 'public'
      ),
      'non_internal_triggers', (
        select count(*)::bigint
        from pg_trigger t
        join pg_class tc on tc.oid = t.tgrelid
        join pg_namespace tn on tn.oid = tc.relnamespace
        where tn.nspname = 'public' and not t.tgisinternal
      )
    ) as summary
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p');
  `,
  authForeignKeys: `
    select
      n.nspname as source_schema,
      c.relname as source_table,
      a.attname as source_column,
      con.conname as constraint_name,
      pg_get_constraintdef(con.oid) as definition
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_class rc on rc.oid = con.confrelid
    join pg_namespace rn on rn.oid = rc.relnamespace
    join unnest(con.conkey) with ordinality k(attnum, ord) on true
    join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
    where con.contype = 'f'
      and rn.nspname = 'auth'
      and rc.relname = 'users'
    order by n.nspname, c.relname, con.conname, k.ord;
  `,
  storageSummary: `
    select
      b.id as bucket_id,
      b.public,
      b.file_size_limit,
      b.allowed_mime_types,
      count(o.id)::bigint as objects,
      coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint as bytes,
      count(o.id) filter (where o.metadata ? 'eTag')::bigint as with_etag,
      count(o.id) filter (where o.metadata ? 'checksum')::bigint as with_checksum
    from storage.buckets b
    left join storage.objects o on o.bucket_id = b.id
    group by b.id, b.public, b.file_size_limit, b.allowed_mime_types
    order by b.id;
  `,
};

function parseArguments(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith("--")) {
      throw new Error(`Unexpected argument: ${argument}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${argument}`);
    }
    args.set(argument, value);
    index += 1;
  }
  return args;
}

async function accessToken(args) {
  const direct = process.env.SUPABASE_ACCESS_TOKEN?.trim();
  if (direct) return direct;

  const tokenFile = args.get("--token-file") ?? process.env.SUPABASE_ACCESS_TOKEN_FILE;
  if (!tokenFile) {
    throw new Error(
      "Set SUPABASE_ACCESS_TOKEN or provide --token-file /secure/path/to/access-token.",
    );
  }

  const token = (await readFile(tokenFile, "utf8")).trim();
  if (!token) throw new Error("The Supabase access-token file is empty.");
  return token;
}

async function runReadOnlyQuery({ projectRef, token, query }) {
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/database/query/read-only`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    },
  );

  if (!response.ok) {
    const message = (await response.text()).slice(0, 1_000);
    throw new Error(`Supabase read-only query failed (${response.status}): ${message}`);
  }

  return response.json();
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const projectRef = args.get("--project-ref")?.trim();
  if (!projectRef || !/^[a-z0-9]{20}$/.test(projectRef)) {
    throw new Error("Provide a valid 20-character --project-ref.");
  }

  const token = await accessToken(args);
  const inventory = {};
  for (const [name, query] of Object.entries(QUERIES)) {
    inventory[name] = await runReadOnlyQuery({ projectRef, token, query });
  }

  process.stdout.write(`${JSON.stringify({
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    projectRef,
    piiIncluded: false,
    inventory,
  }, null, 2)}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
