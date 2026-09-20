#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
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
  authorityApproval: "I_APPROVE_COMMUNITY_STAGING_004_006",
  adminApproval: "I_APPROVE_COMMUNITY_STAGING_007_009",
  adminShellApproval: "I_APPROVE_ADMIN_SHELL_STAGING_001_003",
  adminDashboardApproval: "I_APPROVE_ADMIN_DASHBOARD_STAGING_004_006",
  adminApplicationsApproval: "I_APPROVE_ADMIN_APPLICATIONS_STAGING_007_009",
});

const PHASES = new Set([
  "inspect-prerequisites",
  "inspect-runtime-prerequisites",
  "install-and-create-fixture",
  "repair-community-write-policies",
  "accept-runtime",
  "cleanup-fixture",
  "install-community-admin-authority",
  "accept-community-admin-runtime",
  "cleanup-community-admin-fixtures",
  "install-admin-shell-authority",
  "accept-admin-shell-runtime",
  "cleanup-admin-shell-fixtures",
  "install-admin-dashboard-authority",
  "accept-admin-dashboard-runtime",
  "cleanup-admin-dashboard-fixtures",
  "install-admin-applications-authority",
  "accept-admin-applications-runtime",
  "cleanup-admin-applications-fixtures",
]);
const ADMIN_PHASES = new Set([
  "install-community-admin-authority",
  "accept-community-admin-runtime",
  "cleanup-community-admin-fixtures",
]);
const ADMIN_SHELL_PHASES = new Set([
  "install-admin-shell-authority",
  "accept-admin-shell-runtime",
  "cleanup-admin-shell-fixtures",
]);
const ADMIN_DASHBOARD_PHASES = new Set([
  "install-admin-dashboard-authority",
  "accept-admin-dashboard-runtime",
  "cleanup-admin-dashboard-fixtures",
]);
const ADMIN_APPLICATIONS_PHASES = new Set([
  "install-admin-applications-authority",
  "accept-admin-applications-runtime",
  "cleanup-admin-applications-fixtures",
]);
const RUNTIME_PHASES = new Set([
  "inspect-runtime-prerequisites",
  "accept-runtime",
  "accept-community-admin-runtime",
  "accept-admin-shell-runtime",
  "accept-admin-dashboard-runtime",
  "accept-admin-applications-runtime",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const sqlDirectory = resolve(scriptDirectory, "../../infra/gcp/sql");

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
  const nonAdminActorId = ADMIN_PHASES.has(phase) ||
      ADMIN_SHELL_PHASES.has(phase) || ADMIN_DASHBOARD_PHASES.has(phase) ||
      ADMIN_APPLICATIONS_PHASES.has(phase)
    ? required(
      environment,
      "ACCQUI_COMMUNITY_STAGING_NON_ADMIN_ACTOR_ID",
    )
    : null;
  const fixtureIdA = ADMIN_APPLICATIONS_PHASES.has(phase)
    ? required(environment, "ACCQUI_COMMUNITY_STAGING_FIXTURE_ID_A")
    : null;
  const fixtureIdB = ADMIN_APPLICATIONS_PHASES.has(phase)
    ? required(environment, "ACCQUI_COMMUNITY_STAGING_FIXTURE_ID_B")
    : null;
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
  if (
    nonAdminActorId !== null &&
    (!UUID_PATTERN.test(nonAdminActorId) || nonAdminActorId === actorId)
  ) {
    throw new CommunityStagingMigrationError("NON_ADMIN_ACTOR_ID_INVALID");
  }
  if (
    fixtureIdA !== null &&
    (
      !UUID_PATTERN.test(fixtureIdA) ||
      !UUID_PATTERN.test(fixtureIdB) ||
      new Set([actorId, nonAdminActorId, fixtureIdA, fixtureIdB]).size !== 4
    )
  ) {
    throw new CommunityStagingMigrationError("FIXTURE_IDS_INVALID");
  }
  for (const key of ["project", "instance", "database"]) {
    if (values[key] !== EXPECTED[key]) {
      throw new CommunityStagingMigrationError(
        `BOUNDARY_${key.toUpperCase()}_MISMATCH`,
      );
    }
  }
  const expectedApproval = ADMIN_APPLICATIONS_PHASES.has(phase)
    ? EXPECTED.adminApplicationsApproval
    : ADMIN_DASHBOARD_PHASES.has(phase)
      ? EXPECTED.adminDashboardApproval
    : ADMIN_SHELL_PHASES.has(phase)
      ? EXPECTED.adminShellApproval
    : ADMIN_PHASES.has(phase)
      ? EXPECTED.adminApproval
      : EXPECTED.authorityApproval;
  if (values.approval !== expectedApproval) {
    throw new CommunityStagingMigrationError("BOUNDARY_APPROVAL_MISMATCH");
  }

  const expectedUser = RUNTIME_PHASES.has(phase)
    ? EXPECTED.runtimeUser
    : EXPECTED.migrationUser;
  if (values.sqlUser !== expectedUser) {
    throw new CommunityStagingMigrationError("BOUNDARY_SQL_USER_MISMATCH");
  }
  return {
    phase,
    actorId,
    nonAdminActorId,
    fixtureIdA,
    fixtureIdB,
    ...values,
  };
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

async function applyMigrationStepsWithinTransaction(client, steps) {
  let acceptanceIndex = 0;
  for (const [index, { sql, terminal, variables }] of steps.entries()) {
      if (terminal !== "COMMIT;" && terminal !== "ROLLBACK;") {
        throw new CommunityStagingMigrationError("SQL_TERMINAL_INVALID");
      }
      const body = unwrapTransaction(prepareSql(sql, variables), terminal);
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
}

async function applyAtomicMigrationSteps(client, steps) {
  await client.query("BEGIN");
  try {
    await applyMigrationStepsWithinTransaction(client, steps);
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

async function inspectRuntimePrerequisites(client) {
  const result = await client.query(`
    SELECT
      pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NOT NULL
        AS identity_helper,
      pg_catalog.to_regprocedure(
        'accqui_runtime.community_admin_context()'
      ) IS NOT NULL AS admin_context,
      pg_catalog.to_regprocedure(
        'accqui_runtime.create_community_announcement(text,text,boolean)'
      ) IS NOT NULL AS create_announcement,
      pg_catalog.to_regprocedure(
        'accqui_runtime.create_community_event(text,text,timestamptz,text,text)'
      ) IS NOT NULL AS create_event,
      pg_catalog.to_regprocedure(
        'accqui_runtime.delete_community_post(uuid)'
      ) IS NOT NULL AS delete_post,
      pg_catalog.to_regprocedure(
        'accqui_runtime.delete_community_event(uuid)'
      ) IS NOT NULL AS delete_event,
      pg_catalog.to_regprocedure(
        'accqui_runtime.set_community_post_pinned(uuid,boolean)'
      ) IS NOT NULL AS set_pinned,
      NOT pg_catalog.has_table_privilege(
        current_user,
        'public.community_posts',
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      ) AS posts_direct_writes_denied,
      NOT pg_catalog.has_table_privilege(
        current_user,
        'public.community_events',
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      ) AS events_direct_writes_denied,
      NOT pg_catalog.has_table_privilege(
        current_user,
        'public.audit_logs',
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      ) AS audit_direct_writes_denied
  `);
  const evidence = result.rows[0] ?? {};
  if (Object.values(evidence).some((value) => value !== true)) {
    throw new CommunityStagingMigrationError(
      "RUNTIME_PREREQUISITE_MISMATCH",
    );
  }
  return { runtimePrerequisitesAccepted: true };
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

function communityAdminFixtureEmails(boundary) {
  return {
    admin: `community-admin-acceptance-${boundary.actorId}@invalid.accqui.test`,
    nonAdmin:
      `community-member-acceptance-${boundary.nonAdminActorId}@invalid.accqui.test`,
  };
}

async function installCommunityAdminAuthority(client, boundary) {
  const emails = communityAdminFixtureEmails(boundary);
  const prerequisite = await client.query(`
    SELECT
      pg_catalog.to_regclass('app_identity.users') IS NOT NULL
        AS identity_users,
      pg_catalog.to_regclass('public.profiles') IS NOT NULL AS profiles,
      pg_catalog.to_regclass('public.community_posts') IS NOT NULL
        AS community_posts,
      pg_catalog.to_regclass('public.community_events') IS NOT NULL
        AS community_events,
      pg_catalog.to_regclass('public.audit_logs') IS NOT NULL AS audit_logs,
      pg_catalog.to_regprocedure(
        'accqui_runtime.create_community_discussion(text,text)'
      ) IS NOT NULL AS community_writes,
      pg_catalog.to_regprocedure(
        'accqui_runtime.community_admin_context()'
      ) IS NULL AS admin_authority_absent
  `);
  if (Object.values(prerequisite.rows[0] ?? {}).some((value) => value !== true)) {
    throw new CommunityStagingMigrationError(
      "ADMIN_FOUNDATION_PREREQUISITE_MISMATCH",
    );
  }

  const collision = await client.query(
    `
      SELECT
        (SELECT pg_catalog.count(*)::int
         FROM app_identity.users
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS users,
        (SELECT pg_catalog.count(*)::int
         FROM public.profiles
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS profiles
    `,
    [
      [boundary.actorId, boundary.nonAdminActorId],
      [emails.admin, emails.nonAdmin],
    ],
  );
  if (
    collision.rows[0]?.users !== 0 ||
    collision.rows[0]?.profiles !== 0
  ) {
    throw new CommunityStagingMigrationError("ADMIN_FIXTURE_COLLISION");
  }

  const steps = await Promise.all([
    ["community/007_community_admin_authority.sql", "COMMIT;", undefined],
    [
      "community/008_community_admin_acceptance.sql",
      "ROLLBACK;",
      {
        community_admin_acceptance_actor_id: boundary.actorId,
        community_non_admin_acceptance_actor_id: boundary.nonAdminActorId,
      },
    ],
  ].map(async ([name, terminal, variables]) => ({
    sql: await readFile(join(sqlDirectory, name), "utf8"),
    terminal,
    variables,
  })));

  await client.query("BEGIN");
  try {
    const users = await client.query(
      `
        INSERT INTO app_identity.users (
          id,
          email,
          status,
          created_at,
          updated_at
        )
        VALUES
          ($1::uuid, $2::text, 'DISABLED', now(), now()),
          ($3::uuid, $4::text, 'DISABLED', now(), now())
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const profiles = await client.query(
      `
        INSERT INTO public.profiles (id, email, role)
        VALUES
          ($1::uuid, $2::text, 'super_admin'::public.user_role),
          ($3::uuid, $4::text, 'applicant'::public.user_role)
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    if (users.rowCount !== 2 || profiles.rowCount !== 2) {
      throw new CommunityStagingMigrationError("ADMIN_FIXTURE_CREATE_FAILED");
    }
    await applyMigrationStepsWithinTransaction(client, steps);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }

  const installed = await client.query(`
    SELECT pg_catalog.count(*)::int AS count
    FROM accqui_runtime.schema_migrations
    WHERE migration_key = 'community/007_community_admin_authority'
  `);
  if (installed.rows[0]?.count !== 1) {
    throw new CommunityStagingMigrationError(
      "ADMIN_MIGRATION_NOT_RECORDED",
    );
  }
  return {
    communityAdminAuthorityInstalled: true,
    isolatedAdminFixturesCreated: true,
  };
}

async function acceptCommunityAdminRuntime(client, boundary) {
  await runRuntimeAcceptanceStep(1, async () => {
    await client.query(
      await readSql("community/009_community_admin_runtime_acceptance.sql", {
        community_admin_acceptance_actor_id: boundary.actorId,
        community_non_admin_acceptance_actor_id: boundary.nonAdminActorId,
      }),
    );
  });
  return {
    communityAdminRuntimeAcceptance: true,
    rollbackExact: true,
  };
}

async function cleanupCommunityAdminFixtures(client, boundary) {
  const emails = communityAdminFixtureEmails(boundary);
  await client.query("BEGIN");
  try {
    // Community tables use forced RLS and reject identity-free access, even
    // from the migration role. Install the exact disabled admin fixture as a
    // transaction-local actor so cleanup remains policy-checked and the
    // pooled connection clears the context automatically on COMMIT/ROLLBACK.
    await client.query(
      "SELECT pg_catalog.set_config('app.current_user_id', $1::text, true)",
      [boundary.actorId],
    );
    const dependentRows = await client.query(
      `
        SELECT
          (SELECT pg_catalog.count(*)::int
           FROM public.community_posts
           WHERE author_id = ANY($1::uuid[])) AS posts,
          (SELECT pg_catalog.count(*)::int
           FROM public.community_comments
           WHERE author_id = ANY($1::uuid[])) AS comments,
          (SELECT pg_catalog.count(*)::int
           FROM public.audit_logs
           WHERE actor_id = ANY($1::uuid[])) AS audits
      `,
      [[boundary.actorId, boundary.nonAdminActorId]],
    );
    if (
      Object.values(dependentRows.rows[0] ?? {})
        .some((value) => value !== 0)
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_FIXTURE_HAS_DEPENDENCIES",
      );
    }

    const profiles = await client.query(
      `
        DELETE FROM public.profiles
        WHERE (id, email) IN (
          ($1::uuid, $2::text),
          ($3::uuid, $4::text)
        )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const users = await client.query(
      `
        DELETE FROM app_identity.users
        WHERE status = 'DISABLED'
          AND (id, email) IN (
            ($1::uuid, $2::text),
            ($3::uuid, $4::text)
          )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    if (profiles.rowCount !== 2 || users.rowCount !== 2) {
      throw new CommunityStagingMigrationError(
        "ADMIN_FIXTURE_CLEANUP_MISMATCH",
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return { isolatedAdminFixturesRetired: true };
}

function adminShellFixtureEmails(boundary) {
  return {
    admin: `admin-shell-acceptance-${boundary.actorId}@invalid.accqui.test`,
    nonAdmin:
      `admin-shell-member-${boundary.nonAdminActorId}@invalid.accqui.test`,
  };
}

const ADMIN_SHELL_TEMPLATE_KEY = "__accqui_admin_shell_acceptance__";

async function installAdminShellAuthority(client, boundary) {
  const emails = adminShellFixtureEmails(boundary);
  const prerequisite = await client.query(`
    SELECT
      pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NOT NULL
        AS migration_registry,
      pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NOT NULL
        AS identity_helper,
      pg_catalog.to_regclass('app_identity.users') IS NOT NULL
        AS identity_users,
      pg_catalog.to_regclass('public.profiles') IS NOT NULL AS profiles,
      pg_catalog.to_regclass('public.email_template_overrides') IS NOT NULL
        AS email_template_overrides,
      pg_catalog.to_regprocedure(
        'accqui_runtime.admin_shell_profile()'
      ) IS NULL AS admin_shell_absent
  `);
  if (Object.values(prerequisite.rows[0] ?? {}).some((value) => value !== true)) {
    throw new CommunityStagingMigrationError(
      "ADMIN_SHELL_FOUNDATION_PREREQUISITE_MISMATCH",
    );
  }

  const collision = await client.query(
    `
      SELECT
        (SELECT pg_catalog.count(*)::int
         FROM app_identity.users
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS users,
        (SELECT pg_catalog.count(*)::int
         FROM public.profiles
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS profiles,
        (SELECT pg_catalog.count(*)::int
         FROM public.email_template_overrides
         WHERE template_key = $3::text) AS templates
    `,
    [
      [boundary.actorId, boundary.nonAdminActorId],
      [emails.admin, emails.nonAdmin],
      ADMIN_SHELL_TEMPLATE_KEY,
    ],
  );
  if (Object.values(collision.rows[0] ?? {}).some((value) => value !== 0)) {
    throw new CommunityStagingMigrationError("ADMIN_SHELL_FIXTURE_COLLISION");
  }

  const steps = await Promise.all([
    ["admin-shell/001_admin_shell_read_authority.sql", "COMMIT;"],
    ["admin-shell/002_admin_shell_read_acceptance.sql", "ROLLBACK;"],
  ].map(async ([name, terminal]) => ({
    sql: await readFile(join(sqlDirectory, name), "utf8"),
    terminal,
  })));

  await client.query("BEGIN");
  try {
    const users = await client.query(
      `
        INSERT INTO app_identity.users (
          id,
          email,
          status,
          created_at,
          updated_at
        )
        VALUES
          ($1::uuid, $2::text, 'DISABLED', now(), now()),
          ($3::uuid, $4::text, 'DISABLED', now(), now())
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const profiles = await client.query(
      `
        INSERT INTO public.profiles (id, email, full_name, role)
        VALUES
          ($1::uuid, $2::text, 'Admin Shell Acceptance',
            'super_admin'::public.user_role),
          ($3::uuid, $4::text, 'Admin Shell Member',
            'applicant'::public.user_role)
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const template = await client.query(
      `
        INSERT INTO public.email_template_overrides (
          template_key,
          disabled
        )
        VALUES ($1::text, true)
        RETURNING template_key
      `,
      [ADMIN_SHELL_TEMPLATE_KEY],
    );
    if (
      users.rowCount !== 2 ||
      profiles.rowCount !== 2 ||
      template.rowCount !== 1
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_SHELL_FIXTURE_CREATE_FAILED",
      );
    }
    await applyMigrationStepsWithinTransaction(client, steps);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }

  const installed = await client.query(`
    SELECT pg_catalog.count(*)::int AS count
    FROM accqui_runtime.schema_migrations
    WHERE migration_key = 'admin-shell/001_admin_shell_read_authority'
  `);
  if (installed.rows[0]?.count !== 1) {
    throw new CommunityStagingMigrationError(
      "ADMIN_SHELL_MIGRATION_NOT_RECORDED",
    );
  }
  return {
    adminShellAuthorityInstalled: true,
    isolatedAdminShellFixturesCreated: true,
  };
}

async function acceptAdminShellRuntime(client, boundary) {
  await runRuntimeAcceptanceStep(1, async () => {
    await client.query(
      await readSql("admin-shell/003_admin_shell_runtime_acceptance.sql", {
        admin_shell_acceptance_actor_id: boundary.actorId,
        admin_shell_non_admin_actor_id: boundary.nonAdminActorId,
      }),
    );
  });
  return {
    adminShellRuntimeAcceptance: true,
    nonAdminRefusalAccepted: true,
    rollbackExact: true,
  };
}

async function cleanupAdminShellFixtures(client, boundary) {
  const emails = adminShellFixtureEmails(boundary);
  await client.query("BEGIN");
  try {
    await client.query(
      "SELECT pg_catalog.set_config('app.current_user_id', $1::text, true)",
      [boundary.actorId],
    );
    const template = await client.query(
      `
        DELETE FROM public.email_template_overrides
        WHERE template_key = $1::text
          AND disabled IS TRUE
      `,
      [ADMIN_SHELL_TEMPLATE_KEY],
    );
    const profiles = await client.query(
      `
        DELETE FROM public.profiles
        WHERE (id, email) IN (
          ($1::uuid, $2::text),
          ($3::uuid, $4::text)
        )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const users = await client.query(
      `
        DELETE FROM app_identity.users
        WHERE status = 'DISABLED'
          AND (id, email) IN (
            ($1::uuid, $2::text),
            ($3::uuid, $4::text)
          )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    if (
      template.rowCount !== 1 ||
      profiles.rowCount !== 2 ||
      users.rowCount !== 2
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_SHELL_FIXTURE_CLEANUP_MISMATCH",
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return { isolatedAdminShellFixturesRetired: true };
}

function adminDashboardFixtureEmails(boundary) {
  return {
    admin: `admin-dashboard-${boundary.actorId}@invalid.accqui.test`,
    nonAdmin:
      `admin-dashboard-member-${boundary.nonAdminActorId}@invalid.accqui.test`,
    submitted:
      `admin-dashboard-applicant-${boundary.actorId}@invalid.accqui.test`,
    draft:
      `admin-dashboard-draft-${boundary.nonAdminActorId}@invalid.accqui.test`,
  };
}

async function installAdminDashboardAuthority(client, boundary) {
  const emails = adminDashboardFixtureEmails(boundary);
  const prerequisite = await client.query(`
    SELECT
      pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NOT NULL
        AS migration_registry,
      pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NOT NULL
        AS identity_helper,
      pg_catalog.to_regclass('app_identity.users') IS NOT NULL
        AS identity_users,
      pg_catalog.to_regclass('public.profiles') IS NOT NULL AS profiles,
      pg_catalog.to_regclass('public.applicants') IS NOT NULL AS applicants,
      pg_catalog.to_regprocedure(
        'accqui_runtime.admin_shell_profile()'
      ) IS NOT NULL AS admin_shell_installed,
      pg_catalog.to_regprocedure(
        'accqui_runtime.admin_dashboard_stats()'
      ) IS NULL AS admin_dashboard_absent
  `);
  if (Object.values(prerequisite.rows[0] ?? {}).some((value) => value !== true)) {
    throw new CommunityStagingMigrationError(
      "ADMIN_DASHBOARD_FOUNDATION_PREREQUISITE_MISMATCH",
    );
  }

  const collision = await client.query(
    `
      SELECT
        (SELECT pg_catalog.count(*)::int
         FROM app_identity.users
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS users,
        (SELECT pg_catalog.count(*)::int
         FROM public.profiles
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS profiles,
        (SELECT pg_catalog.count(*)::int
         FROM public.applicants
         WHERE id = ANY($1::uuid[]) OR email = ANY($3::text[])) AS applicants
    `,
    [
      [boundary.actorId, boundary.nonAdminActorId],
      [emails.admin, emails.nonAdmin],
      [emails.submitted, emails.draft],
    ],
  );
  if (Object.values(collision.rows[0] ?? {}).some((value) => value !== 0)) {
    throw new CommunityStagingMigrationError(
      "ADMIN_DASHBOARD_FIXTURE_COLLISION",
    );
  }

  const steps = await Promise.all([
    ["admin-shell/004_admin_dashboard_read_authority.sql", "COMMIT;"],
    ["admin-shell/005_admin_dashboard_read_acceptance.sql", "ROLLBACK;"],
  ].map(async ([name, terminal]) => ({
    sql: await readFile(join(sqlDirectory, name), "utf8"),
    terminal,
  })));

  await client.query("BEGIN");
  try {
    const users = await client.query(
      `
        INSERT INTO app_identity.users (
          id,
          email,
          status,
          created_at,
          updated_at
        )
        VALUES
          ($1::uuid, $2::text, 'DISABLED', now(), now()),
          ($3::uuid, $4::text, 'DISABLED', now(), now())
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const profiles = await client.query(
      `
        INSERT INTO public.profiles (id, email, full_name, role)
        VALUES
          ($1::uuid, $2::text, 'Admin Dashboard Acceptance',
            'super_admin'::public.user_role),
          ($3::uuid, $4::text, 'Admin Dashboard Member',
            'applicant'::public.user_role)
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const applicants = await client.query(
      `
        INSERT INTO public.applicants (
          id,
          user_id,
          email,
          full_name,
          status,
          draft,
          submitted_at
        )
        VALUES
          ($1::uuid, $1::uuid, $2::text, 'Dashboard Submitted',
            'accepted'::public.application_status, false,
            '9999-12-30 00:00:00+00'::timestamptz),
          ($3::uuid, $3::uuid, $4::text, 'Dashboard Draft',
            'accepted'::public.application_status, true,
            '9999-12-31 00:00:00+00'::timestamptz)
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.submitted,
        boundary.nonAdminActorId,
        emails.draft,
      ],
    );
    if (
      users.rowCount !== 2 ||
      profiles.rowCount !== 2 ||
      applicants.rowCount !== 2
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_DASHBOARD_FIXTURE_CREATE_FAILED",
      );
    }
    await applyMigrationStepsWithinTransaction(client, steps);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }

  const installed = await client.query(`
    SELECT pg_catalog.count(*)::int AS count
    FROM accqui_runtime.schema_migrations
    WHERE migration_key = 'admin-shell/004_admin_dashboard_read_authority'
  `);
  if (installed.rows[0]?.count !== 1) {
    throw new CommunityStagingMigrationError(
      "ADMIN_DASHBOARD_MIGRATION_NOT_RECORDED",
    );
  }
  return {
    adminDashboardAuthorityInstalled: true,
    isolatedAdminDashboardFixturesCreated: true,
  };
}

async function acceptAdminDashboardRuntime(client, boundary) {
  await runRuntimeAcceptanceStep(1, async () => {
    await client.query(
      await readSql("admin-shell/006_admin_dashboard_runtime_acceptance.sql", {
        admin_dashboard_acceptance_actor_id: boundary.actorId,
        admin_dashboard_non_admin_actor_id: boundary.nonAdminActorId,
      }),
    );
  });
  return {
    adminDashboardRuntimeAcceptance: true,
    nonAdminRefusalAccepted: true,
    rollbackExact: true,
  };
}

async function cleanupAdminDashboardFixtures(client, boundary) {
  const emails = adminDashboardFixtureEmails(boundary);
  await client.query("BEGIN");
  try {
    const applicants = await client.query(
      `
        DELETE FROM public.applicants
        WHERE (id, email, draft) IN (
          ($1::uuid, $2::text, false),
          ($3::uuid, $4::text, true)
        )
      `,
      [
        boundary.actorId,
        emails.submitted,
        boundary.nonAdminActorId,
        emails.draft,
      ],
    );
    const profiles = await client.query(
      `
        DELETE FROM public.profiles
        WHERE (id, email) IN (
          ($1::uuid, $2::text),
          ($3::uuid, $4::text)
        )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const users = await client.query(
      `
        DELETE FROM app_identity.users
        WHERE status = 'DISABLED'
          AND (id, email) IN (
            ($1::uuid, $2::text),
            ($3::uuid, $4::text)
          )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    if (
      applicants.rowCount !== 2 ||
      profiles.rowCount !== 2 ||
      users.rowCount !== 2
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_DASHBOARD_FIXTURE_CLEANUP_MISMATCH",
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return { isolatedAdminDashboardFixturesRetired: true };
}

function adminApplicationsFixtureEmails(boundary) {
  return {
    admin: `admin-applications-${boundary.actorId}@invalid.accqui.test`,
    nonAdmin:
      `admin-applications-member-${boundary.nonAdminActorId}@invalid.accqui.test`,
    scored: `admin-applications-scored-${boundary.fixtureIdA}@invalid.accqui.test`,
    unscored:
      `admin-applications-unscored-${boundary.fixtureIdB}@invalid.accqui.test`,
    draft:
      `admin-applications-draft-${boundary.nonAdminActorId}@invalid.accqui.test`,
  };
}

async function installAdminApplicationsAuthority(client, boundary) {
  const emails = adminApplicationsFixtureEmails(boundary);
  const prerequisite = await client.query(`
    SELECT
      pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NOT NULL
        AS migration_registry,
      pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NOT NULL
        AS identity_helper,
      pg_catalog.to_regclass('app_identity.users') IS NOT NULL
        AS identity_users,
      pg_catalog.to_regclass('public.profiles') IS NOT NULL AS profiles,
      pg_catalog.to_regclass('public.applicants') IS NOT NULL AS applicants,
      pg_catalog.to_regclass('public.candidate_scores') IS NOT NULL AS scores,
      pg_catalog.to_regprocedure(
        'accqui_runtime.admin_dashboard_stats()'
      ) IS NOT NULL AS admin_dashboard_installed,
      pg_catalog.to_regprocedure(
        'accqui_runtime.admin_applications_count(text,text)'
      ) IS NULL AS admin_applications_absent
  `);
  if (Object.values(prerequisite.rows[0] ?? {}).some((value) => value !== true)) {
    throw new CommunityStagingMigrationError(
      "ADMIN_APPLICATIONS_FOUNDATION_PREREQUISITE_MISMATCH",
    );
  }

  const actorIds = [boundary.actorId, boundary.nonAdminActorId];
  const applicantIds = [
    boundary.fixtureIdA,
    boundary.fixtureIdB,
    boundary.nonAdminActorId,
  ];
  const collision = await client.query(
    `
      SELECT
        (SELECT pg_catalog.count(*)::int
         FROM app_identity.users
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS users,
        (SELECT pg_catalog.count(*)::int
         FROM public.profiles
         WHERE id = ANY($1::uuid[]) OR email = ANY($2::text[])) AS profiles,
        (SELECT pg_catalog.count(*)::int
         FROM public.applicants
         WHERE id = ANY($3::uuid[]) OR email = ANY($4::text[])) AS applicants,
        (SELECT pg_catalog.count(*)::int
         FROM public.candidate_scores
         WHERE applicant_id = ANY($3::uuid[])) AS scores
    `,
    [
      actorIds,
      [emails.admin, emails.nonAdmin],
      applicantIds,
      [emails.scored, emails.unscored, emails.draft],
    ],
  );
  if (Object.values(collision.rows[0] ?? {}).some((value) => value !== 0)) {
    throw new CommunityStagingMigrationError(
      "ADMIN_APPLICATIONS_FIXTURE_COLLISION",
    );
  }

  const steps = await Promise.all([
    ["admin-shell/007_admin_applications_read_authority.sql", "COMMIT;"],
    ["admin-shell/008_admin_applications_read_acceptance.sql", "ROLLBACK;"],
  ].map(async ([name, terminal]) => ({
    sql: await readFile(join(sqlDirectory, name), "utf8"),
    terminal,
  })));

  await client.query("BEGIN");
  try {
    const users = await client.query(
      `
        INSERT INTO app_identity.users (
          id,
          email,
          status,
          created_at,
          updated_at
        )
        VALUES
          ($1::uuid, $2::text, 'DISABLED', now(), now()),
          ($3::uuid, $4::text, 'DISABLED', now(), now())
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const profiles = await client.query(
      `
        INSERT INTO public.profiles (id, email, full_name, role)
        VALUES
          ($1::uuid, $2::text, 'Admin Applications Acceptance',
            'super_admin'::public.user_role),
          ($3::uuid, $4::text, 'Admin Applications Member',
            'applicant'::public.user_role)
        RETURNING id
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const applicants = await client.query(
      `
        INSERT INTO public.applicants (
          id,
          email,
          full_name,
          status,
          draft,
          submitted_at
        )
        VALUES
          ($1::uuid, $2::text, 'Applications %_literal Scored',
            'accepted'::public.application_status, false,
            '9999-12-29 00:00:00+00'::timestamptz),
          ($3::uuid, $4::text, 'Applications Newest Unscored',
            'accepted'::public.application_status, false,
            '9999-12-30 00:00:00+00'::timestamptz),
          ($5::uuid, $6::text, 'Applications %_literal Draft',
            'accepted'::public.application_status, true,
            '9999-12-31 00:00:00+00'::timestamptz)
        RETURNING id
      `,
      [
        boundary.fixtureIdA,
        emails.scored,
        boundary.fixtureIdB,
        emails.unscored,
        boundary.nonAdminActorId,
        emails.draft,
      ],
    );
    const scores = await client.query(
      `
        INSERT INTO public.candidate_scores (
          applicant_id,
          ownership,
          execution,
          communication,
          curiosity,
          mission_alignment,
          creativity,
          reliability
        )
        VALUES ($1::uuid, 20, 20, 15, 15, 10, 10, 10)
        RETURNING applicant_id
      `,
      [boundary.fixtureIdA],
    );
    if (
      users.rowCount !== 2 ||
      profiles.rowCount !== 2 ||
      applicants.rowCount !== 3 ||
      scores.rowCount !== 1
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_APPLICATIONS_FIXTURE_CREATE_FAILED",
      );
    }
    await applyMigrationStepsWithinTransaction(client, steps);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }

  const installed = await client.query(`
    SELECT pg_catalog.count(*)::int AS count
    FROM accqui_runtime.schema_migrations
    WHERE migration_key = 'admin-shell/007_admin_applications_read_authority'
  `);
  if (installed.rows[0]?.count !== 1) {
    throw new CommunityStagingMigrationError(
      "ADMIN_APPLICATIONS_MIGRATION_NOT_RECORDED",
    );
  }
  return {
    adminApplicationsAuthorityInstalled: true,
    isolatedAdminApplicationsFixturesCreated: true,
  };
}

async function acceptAdminApplicationsRuntime(client, boundary) {
  await runRuntimeAcceptanceStep(1, async () => {
    await client.query(
      await readSql("admin-shell/009_admin_applications_runtime_acceptance.sql", {
        admin_applications_acceptance_actor_id: boundary.actorId,
        admin_applications_non_admin_actor_id: boundary.nonAdminActorId,
        admin_applications_scored_id: boundary.fixtureIdA,
        admin_applications_unscored_id: boundary.fixtureIdB,
      }),
    );
  });
  return {
    adminApplicationsRuntimeAcceptance: true,
    literalSearchAccepted: true,
    scoreAndSubmittedSortAccepted: true,
    nonAdminRefusalAccepted: true,
    rollbackExact: true,
  };
}

async function cleanupAdminApplicationsFixtures(client, boundary) {
  const emails = adminApplicationsFixtureEmails(boundary);
  await client.query("BEGIN");
  try {
    const scores = await client.query(
      `
        DELETE FROM public.candidate_scores
        WHERE applicant_id = $1::uuid
      `,
      [boundary.fixtureIdA],
    );
    const applicants = await client.query(
      `
        DELETE FROM public.applicants
        WHERE (id, email, draft) IN (
          ($1::uuid, $2::text, false),
          ($3::uuid, $4::text, false),
          ($5::uuid, $6::text, true)
        )
      `,
      [
        boundary.fixtureIdA,
        emails.scored,
        boundary.fixtureIdB,
        emails.unscored,
        boundary.nonAdminActorId,
        emails.draft,
      ],
    );
    const profiles = await client.query(
      `
        DELETE FROM public.profiles
        WHERE (id, email) IN (
          ($1::uuid, $2::text),
          ($3::uuid, $4::text)
        )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    const users = await client.query(
      `
        DELETE FROM app_identity.users
        WHERE status = 'DISABLED'
          AND (id, email) IN (
            ($1::uuid, $2::text),
            ($3::uuid, $4::text)
          )
      `,
      [
        boundary.actorId,
        emails.admin,
        boundary.nonAdminActorId,
        emails.nonAdmin,
      ],
    );
    if (
      scores.rowCount !== 1 ||
      applicants.rowCount !== 3 ||
      profiles.rowCount !== 2 ||
      users.rowCount !== 2
    ) {
      throw new CommunityStagingMigrationError(
        "ADMIN_APPLICATIONS_FIXTURE_CLEANUP_MISMATCH",
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return { isolatedAdminApplicationsFixturesRetired: true };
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
        : boundary.phase === "inspect-runtime-prerequisites"
          ? await inspectRuntimePrerequisites(client)
        : boundary.phase === "install-and-create-fixture"
          ? await installAndCreateFixture(client, boundary)
          : boundary.phase === "repair-community-write-policies"
            ? await repairCommunityWritePolicies(client)
            : boundary.phase === "accept-runtime"
              ? await acceptRuntime(client, boundary)
              : boundary.phase === "cleanup-fixture"
                ? await cleanupFixture(client, boundary)
                : boundary.phase === "install-community-admin-authority"
                  ? await installCommunityAdminAuthority(client, boundary)
                : boundary.phase === "accept-community-admin-runtime"
                  ? await acceptCommunityAdminRuntime(client, boundary)
                  : boundary.phase === "cleanup-community-admin-fixtures"
                    ? await cleanupCommunityAdminFixtures(client, boundary)
                    : boundary.phase === "install-admin-shell-authority"
                      ? await installAdminShellAuthority(client, boundary)
                    : boundary.phase === "accept-admin-shell-runtime"
                      ? await acceptAdminShellRuntime(client, boundary)
                      : boundary.phase === "cleanup-admin-shell-fixtures"
                        ? await cleanupAdminShellFixtures(client, boundary)
                        : boundary.phase === "install-admin-dashboard-authority"
                          ? await installAdminDashboardAuthority(client, boundary)
                          : boundary.phase === "accept-admin-dashboard-runtime"
                            ? await acceptAdminDashboardRuntime(client, boundary)
                            : boundary.phase === "cleanup-admin-dashboard-fixtures"
                              ? await cleanupAdminDashboardFixtures(client, boundary)
                              : boundary.phase ===
                                  "install-admin-applications-authority"
                                ? await installAdminApplicationsAuthority(
                                  client,
                                  boundary,
                                )
                                : boundary.phase ===
                                    "accept-admin-applications-runtime"
                                  ? await acceptAdminApplicationsRuntime(
                                    client,
                                    boundary,
                                  )
                                  : await cleanupAdminApplicationsFixtures(
                                    client,
                                    boundary,
                                  );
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
