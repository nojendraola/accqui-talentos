#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg from "pg";

const EXPECTED = Object.freeze({
  project: "accqui-rewards-production",
  instance:
    "accqui-rewards-production:europe-west2:accqui-platform-staging",
  database: "accqui_platform",
  migrationUser:
    "accqui-platform-migrate-stg@accqui-rewards-production.iam",
  runtimeUser:
    "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  approval: "I_APPROVE_COMMUNITY_STAGING_004_006",
});

const PHASES = new Set([
  "inspect-prerequisites",
  "install-and-create-fixture",
  "repair-community-write-policies",
  "accept-runtime",
  "cleanup-fixture",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const sqlDirectory = join(scriptDirectory, "sql");

export class CommunityStagingMigrationError extends Error {
  constructor(code, cause) {
    super("Community staging migration failed.", { cause });
    this.name = "CommunityStagingMigrationError";
    this.code = code;
  }
}

function required(environment, name) {
  const value = environment[name]?.trim();
  if (!value) throw new CommunityStagingMigrationError(`MISSING_${name}`);
  return value;
}

export function assertBoundary(environment) {
  const phase = required(environment, "ACCQUI_COMMUNITY_STAGING_PHASE");
  const actorId = required(environment, "ACCQUI_COMMUNITY_STAGING_ACTOR_ID");
  const values = {
    project: required(environment, "GOOGLE_CLOUD_PROJECT"),
    instance: required(environment, "ACCQUI_PLATFORM_SQL_INSTANCE"),
    database: required(environment, "ACCQUI_PLATFORM_SQL_DATABASE"),
    sqlUser: required(environment, "ACCQUI_PLATFORM_SQL_USER").replace(
      /\.gserviceaccount\.com$/u,
      "",
    ),
    approval: required(
      environment,
      "ACCQUI_COMMUNITY_STAGING_MIGRATION_APPROVED",
    ),
  };

  if (!PHASES.has(phase)) {
    throw new CommunityStagingMigrationError("PHASE_INVALID");
  }
  if (!UUID_PATTERN.test(actorId)) {
    throw new CommunityStagingMigrationError("ACTOR_ID_INVALID");
  }
  for (const key of ["project", "instance", "database", "approval"]) {
    if (values[key] !== EXPECTED[key]) {
      throw new CommunityStagingMigrationError(
        `BOUNDARY_${key.toUpperCase()}_MISMATCH`,
      );
    }
  }

  const expectedUser = phase === "accept-runtime"
    ? EXPECTED.runtimeUser
    : EXPECTED.migrationUser;
  if (values.sqlUser !== expectedUser) {
    throw new CommunityStagingMigrationError("BOUNDARY_SQL_USER_MISMATCH");
  }
  return { phase, actorId, ...values };
}

export function prepareSql(sql, variables = {}) {
  let prepared = sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("\\"))
    .join("\n");
  for (const [name, value] of Object.entries(variables)) {
    if (!UUID_PATTERN.test(value)) {
      throw new CommunityStagingMigrationError("SQL_VARIABLE_INVALID");
    }
    prepared = prepared.replaceAll(`:'${name}'`, `'${value}'`);
  }
  if (/^\s*\\/mu.test(prepared) || /:'[a-z_][a-z0-9_]*'/iu.test(prepared)) {
    throw new CommunityStagingMigrationError("PSQL_META_COMMAND_REMAINS");
  }
  return prepared;
}

function unwrapTransaction(sql, terminalStatement) {
  const lines = sql.split("\n");
  const beginIndexes = lines
    .map((line, index) => line.trim() === "BEGIN;" ? index : -1)
    .filter((index) => index >= 0);
  const terminalIndexes = lines
    .map((line, index) => line.trim() === terminalStatement ? index : -1)
    .filter((index) => index >= 0);
  if (beginIndexes.length !== 1 || terminalIndexes.length !== 1) {
    throw new CommunityStagingMigrationError("SQL_TRANSACTION_SHAPE_INVALID");
  }
  return lines
    .filter((_, index) =>
      index !== beginIndexes[0] && index !== terminalIndexes[0])
    .join("\n");
}

export function prepareAtomicInstallSql(runtimeSql, acceptanceSql) {
  return prepareAtomicMigrationSql([
    { sql: runtimeSql, terminal: "COMMIT;" },
    { sql: acceptanceSql, terminal: "ROLLBACK;" },
  ]);
}

export function prepareAtomicMigrationSql(steps) {
  let acceptanceIndex = 0;
  const bodies = steps.map(({ sql, terminal }) => {
    if (terminal !== "COMMIT;" && terminal !== "ROLLBACK;") {
      throw new CommunityStagingMigrationError("SQL_TERMINAL_INVALID");
    }
    const body = unwrapTransaction(prepareSql(sql), terminal);
    if (terminal === "COMMIT;") return body;
    acceptanceIndex += 1;
    const savepoint = `accqui_acceptance_${acceptanceIndex}`;
    return [
      `SAVEPOINT ${savepoint};`,
      body,
      `ROLLBACK TO SAVEPOINT ${savepoint};`,
      `RELEASE SAVEPOINT ${savepoint};`,
    ].join("\n");
  });
  return `BEGIN;\n${bodies.join("\n")}\nCOMMIT;\n`;
}

async function applyAtomicMigrationSteps(client, steps) {
  await client.query("BEGIN");
  try {
    let acceptanceIndex = 0;
    for (const [index, { sql, terminal }] of steps.entries()) {
      if (terminal !== "COMMIT;" && terminal !== "ROLLBACK;") {
        throw new CommunityStagingMigrationError("SQL_TERMINAL_INVALID");
      }
      const body = unwrapTransaction(prepareSql(sql), terminal);
      const savepoint = terminal === "ROLLBACK;"
        ? `accqui_acceptance_${++acceptanceIndex}`
        : null;
      try {
        if (savepoint) await client.query(`SAVEPOINT ${savepoint}`);
        await client.query(body);
        if (savepoint) {
          await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        }
      } catch (error) {
        const databaseCode = typeof error === "object" && error && "code" in error
          ? String(error.code)
          : "UNEXPECTED";
        throw new CommunityStagingMigrationError(
          `FOUNDATION_STEP_${index + 1}_${databaseCode}`,
          error,
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function readSql(name, variables) {
  const sql = await readFile(join(sqlDirectory, name), "utf8");
  return prepareSql(sql, variables);
}

async function connect(boundary) {
  const connector = new Connector();
  try {
    const options = await connector.getOptions({
      instanceConnectionName: boundary.instance,
      ipType: IpAddressTypes.PRIVATE,
      authType: AuthTypes.IAM,
    });
    const pool = new pg.Pool({
      ...options,
      user: boundary.sqlUser,
      database: boundary.database,
      max: 1,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 35_000,
      statement_timeout: 30_000,
      lock_timeout: 2_000,
      application_name: `accqui-community-${boundary.phase}`,
    });
    return { connector, pool };
  } catch (error) {
    connector.close();
    throw error;
  }
}

async function assertDatabaseIdentity(client, boundary) {
  const result = await client.query(`
    SELECT
      pg_catalog.current_database() AS database,
      session_user AS session_user,
      current_user AS current_user
  `);
  const identity = result.rows[0];
  if (
    identity?.database !== EXPECTED.database ||
    identity?.session_user !== boundary.sqlUser ||
    identity?.current_user !== boundary.sqlUser
  ) {
    throw new CommunityStagingMigrationError("DATABASE_IDENTITY_MISMATCH");
  }
}

async function inspectPrerequisites(client) {
  const result = await client.query(`
    SELECT
      pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NOT NULL
        AS migration_registry,
      pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NOT NULL
        AS identity_helper,
      pg_catalog.to_regclass('app_identity.users') IS NOT NULL
        AS identity_users,
      pg_catalog.to_regclass('public.profiles') IS NOT NULL AS profiles,
      pg_catalog.to_regclass('public.community_posts') IS NOT NULL
        AS community_posts,
      pg_catalog.to_regclass('public.community_comments') IS NOT NULL
        AS community_comments,
      pg_catalog.to_regclass('public.community_events') IS NOT NULL
        AS community_events
  `);
  const evidence = result.rows[0];
  let baseRuntimeInstalled = false;
  let communityReadRuntimeInstalled = false;
  if (evidence?.migration_registry === true) {
    const migrations = await client.query(`
      SELECT migration_key
      FROM accqui_runtime.schema_migrations
      WHERE migration_key IN (
        '001_platform_waitlist_runtime',
        '007_platform_authorisation_context',
        'community/001_community_shadow_runtime'
      )
    `);
    const installed = new Set(migrations.rows.map((row) => row.migration_key));
    baseRuntimeInstalled =
      installed.has('001_platform_waitlist_runtime') &&
      installed.has('007_platform_authorisation_context');
    communityReadRuntimeInstalled = installed.has(
      'community/001_community_shadow_runtime',
    );
  }
  return {
    ...evidence,
    baseRuntimeInstalled,
    communityReadRuntimeInstalled,
  };
}

async function installAndCreateFixture(client, boundary) {
  const prerequisite = await client.query(`
    SELECT
      pg_catalog.to_regnamespace('accqui_runtime') IS NOT NULL
        AS runtime_schema,
      pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NULL
        AS migration_registry_absent,
      pg_catalog.to_regclass('app_identity.users') IS NOT NULL
        AS identity_users,
      pg_catalog.to_regclass('public.waitlist') IS NOT NULL AS waitlist,
      pg_catalog.to_regclass('public.profiles') IS NOT NULL AS profiles,
      pg_catalog.to_regclass('public.community_posts') IS NOT NULL
        AS community_posts,
      pg_catalog.to_regclass('public.community_comments') IS NOT NULL
        AS community_comments,
      pg_catalog.to_regclass('public.community_events') IS NOT NULL
        AS community_events
  `);
  if (Object.values(prerequisite.rows[0] ?? {}).some((value) => value !== true)) {
    throw new CommunityStagingMigrationError("FOUNDATION_PREREQUISITE_MISMATCH");
  }

  const migrationSteps = [
    ["platform/001_platform_waitlist_runtime.sql", "COMMIT;"],
    ["platform/002_platform_waitlist_acceptance.sql", "ROLLBACK;"],
    ["platform/007_platform_authorisation_context.sql", "COMMIT;"],
    ["staging/001_migration_default_privileges.sql", "COMMIT;"],
    ["community/001_community_shadow_runtime.sql", "COMMIT;"],
    ["community/002_community_shadow_acceptance.sql", "ROLLBACK;"],
    ["community/004_community_authority_runtime.sql", "COMMIT;"],
    ["community/005_community_authority_acceptance.sql", "ROLLBACK;"],
  ];
  const migrationSql = await Promise.all(
    migrationSteps.map(async ([name, terminal]) => ({
      sql: await readFile(join(sqlDirectory, name), "utf8"),
      terminal,
    })),
  );
  await applyAtomicMigrationSteps(client, migrationSql);

  const fixtureEmail = `community-acceptance-${boundary.actorId}@invalid.accqui.test`;
  await client.query("BEGIN");
  try {
    const fixture = await client.query(
      `
        INSERT INTO app_identity.users (
          id,
          email,
          status,
          created_at,
          updated_at
        )
        VALUES ($1::uuid, $2::text, 'DISABLED', now(), now())
        RETURNING id
      `,
      [boundary.actorId, fixtureEmail],
    );
    if (fixture.rowCount !== 1) {
      throw new CommunityStagingMigrationError("FIXTURE_CREATE_FAILED");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }

  const installed = await client.query(`
    SELECT pg_catalog.count(*)::int AS count
    FROM accqui_runtime.schema_migrations
    WHERE migration_key IN (
      '001_platform_waitlist_runtime',
      '007_platform_authorisation_context',
      'staging/001_migration_default_privileges',
      'community/001_community_shadow_runtime',
      'community/004_community_authority_runtime'
    )
  `);
  if (installed.rows[0]?.count !== 5) {
    throw new CommunityStagingMigrationError("MIGRATION_NOT_RECORDED");
  }
  return { migrationInstalled: true, fixtureCreated: true };
}

async function readRuntimeCounts(client, actorId) {
  await client.query("BEGIN READ ONLY");
  try {
    await client.query(
      "SELECT pg_catalog.set_config('app.current_user_id', $1::text, true)",
      [actorId],
    );
    const counts = await client.query(`
      SELECT
        (SELECT pg_catalog.count(*)::int FROM public.community_posts) AS posts,
        (SELECT pg_catalog.count(*)::int FROM public.community_comments) AS comments
    `);
    await client.query("ROLLBACK");
    return counts.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function runRuntimeAcceptanceStep(step, operation) {
  try {
    return await operation();
  } catch (error) {
    const databaseCode = typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "UNEXPECTED";
    throw new CommunityStagingMigrationError(
      `RUNTIME_STEP_${step}_${databaseCode}`,
      error,
    );
  }
}

async function acceptRuntime(client, boundary) {
  const before = await runRuntimeAcceptanceStep(
    1,
    () => readRuntimeCounts(client, boundary.actorId),
  );
  await runRuntimeAcceptanceStep(2, async () => {
    await client.query(
      await readSql("community/003_community_runtime_acceptance.sql"),
    );
  });
  await runRuntimeAcceptanceStep(3, async () => {
    await client.query(
      await readSql("community/006_community_write_acceptance.sql", {
        community_acceptance_actor_id: boundary.actorId,
      }),
    );
  });
  const after = await runRuntimeAcceptanceStep(
    4,
    () => readRuntimeCounts(client, boundary.actorId),
  );
  if (
    before?.posts !== after?.posts ||
    before?.comments !== after?.comments
  ) {
    throw new CommunityStagingMigrationError("ROLLBACK_COUNT_MISMATCH");
  }
  return {
    runtimeReadAcceptance: true,
    runtimeWriteAcceptance: true,
    rollbackExact: true,
  };
}

async function repairCommunityWritePolicies(client) {
  const steps = await Promise.all([
    ["community/004_community_authority_runtime.sql", "COMMIT;"],
    ["community/005_community_authority_acceptance.sql", "ROLLBACK;"],
  ].map(async ([name, terminal]) => ({
    sql: await readFile(join(sqlDirectory, name), "utf8"),
    terminal,
  })));
  await applyAtomicMigrationSteps(client, steps);
  return { communityWritePoliciesRepaired: true };
}

async function cleanupFixture(client, boundary) {
  const fixtureEmail = `community-acceptance-${boundary.actorId}@invalid.accqui.test`;
  const dependentRows = await client.query(
    `
      SELECT
        (SELECT pg_catalog.count(*)::int
         FROM public.community_posts WHERE author_id = $1::uuid) AS posts,
        (SELECT pg_catalog.count(*)::int
         FROM public.community_comments WHERE author_id = $1::uuid) AS comments
    `,
    [boundary.actorId],
  );
  if (
    dependentRows.rows[0]?.posts !== 0 ||
    dependentRows.rows[0]?.comments !== 0
  ) {
    throw new CommunityStagingMigrationError("FIXTURE_HAS_DEPENDENCIES");
  }
  const deleted = await client.query(
    `
      DELETE FROM app_identity.users
      WHERE id = $1::uuid
        AND email = $2::text
        AND status = 'DISABLED'
    `,
    [boundary.actorId, fixtureEmail],
  );
  if (deleted.rowCount !== 1) {
    throw new CommunityStagingMigrationError("FIXTURE_CLEANUP_MISMATCH");
  }
  return { fixtureRetired: true };
}

export async function main(environment = process.env) {
  const boundary = assertBoundary(environment);
  const target = await connect(boundary);
  try {
    const client = await target.pool.connect();
    try {
      await assertDatabaseIdentity(client, boundary);
      const evidence = boundary.phase === "inspect-prerequisites"
        ? await inspectPrerequisites(client)
        : boundary.phase === "install-and-create-fixture"
          ? await installAndCreateFixture(client, boundary)
          : boundary.phase === "repair-community-write-policies"
            ? await repairCommunityWritePolicies(client)
          : boundary.phase === "accept-runtime"
            ? await acceptRuntime(client, boundary)
            : await cleanupFixture(client, boundary);
      process.stdout.write(`${JSON.stringify({
        ok: true,
        phase: boundary.phase,
        target: "accqui-platform-staging/accqui_platform",
        productionAuthorityChanged: false,
        piiIncluded: false,
        ...evidence,
      })}\n`);
    } finally {
      client.release();
    }
  } finally {
    await target.pool.end().catch(() => undefined);
    target.connector.close();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    const code = error instanceof CommunityStagingMigrationError
      ? error.code
      : typeof error === "object" && error && "code" in error
        ? String(error.code)
        : "UNEXPECTED";
    process.stderr.write(`${JSON.stringify({ ok: false, code })}\n`);
    process.exitCode = 1;
  });
}
