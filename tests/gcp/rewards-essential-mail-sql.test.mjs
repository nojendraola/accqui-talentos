import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, describe, it, test } from "node:test";
import { QUERIES } from "../../scripts/gcp/rewards-essential-mail-migration.mjs";

const directory = new URL("../../infra/gcp/sql/messaging/", import.meta.url);
const migration = readFileSync(new URL("008_rewards_essential_mail.sql", directory), "utf8");
const acceptance = readFileSync(new URL("009_rewards_essential_mail_acceptance.sql", directory), "utf8");
const digest = (value) => createHash("sha256").update(value).digest("hex");
// Review pin: intentional SQL changes require independent re-review and a new pin.
const reviewedMigrationSha256 = "dc1219dbcdf6aa02287ae6286daf138eb04fb77e84c2a61df0e92cad55e8dab3";
const names = ["enqueue", "claim", "settle", "audit"];
const signatures = [
  "messaging_rewards_essential_enqueue(text,uuid,text,jsonb,timestamptz)",
  "messaging_rewards_essential_claim(timestamptz,text,integer)",
  "messaging_rewards_essential_settle(uuid,uuid,text,text)",
  "messaging_rewards_essential_audit(timestamptz)",
];

test("v1 SQL is pinned, additive and refuses overwrite or duplicate application", () => {
  assert.equal(digest(migration), reviewedMigrationSha256);
  assert.match(migration, /^\\set ON_ERROR_STOP on/u);
  assert.match(migration, /current_database\(\) <> 'accqui_platform'/u);
  assert.match(migration, /session_user <> current_user/u);
  assert.match(migration, /messaging\/001_messaging_runtime/u);
  assert.match(migration, /migration already applied/u);
  assert.match(migration, /contract_version integer NOT NULL DEFAULT 1 CHECK \(contract_version = 1\)/u);
  assert.match(migration, /VALUES \('messaging\/008_rewards_essential_mail'\)/u);
  assert.match(migration, /COMMIT;\s*$/u);
  assert.doesNotMatch(migration, /CREATE OR REPLACE|IF NOT EXISTS|ON CONFLICT|ALTER TABLE public\.|DROP |DELETE FROM/iu);
});

test("ownership compatibility leaves every delivery and settlement byte unchanged", () => {
  const delivery = migration.slice(migration.indexOf("CREATE TABLE accqui_runtime.rewards_essential_mail"));
  assert.equal(digest(delivery), "c15f55ca1e7cb8d739ace5cbf747719d9cd630ca350a21e5219f5d4d2dc48d13");
});

test("exactly four execute-only SECURITY DEFINER functions with private search paths", () => {
  assert.equal((migration.match(/CREATE FUNCTION /gu) ?? []).length, 4);
  assert.equal((migration.match(/SECURITY DEFINER SET search_path = ''/gu) ?? []).length, 4);
  for (const name of names) {
    assert.match(migration, new RegExp(`CREATE FUNCTION accqui_runtime\\.messaging_rewards_essential_${name}\\(`, "u"));
  }
  for (const signature of signatures) {
    assert.ok(migration.includes(`REVOKE ALL ON FUNCTION accqui_runtime.${signature} FROM PUBLIC`));
    assert.ok(migration.includes(`'accqui_runtime.${signature}'`));
  }
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/u);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/u);
  assert.match(migration, /private_owner[\s\S]*TO %I USING \(true\) WITH CHECK \(true\)/u);
  assert.doesNotMatch(migration, /GRANT ALL|GRANT (SELECT|INSERT|UPDATE|DELETE)|GRANT EXECUTE ON ALL/iu);
});

test("binding and digest admit only fresh server-owned voucher occurrences", () => {
  assert.match(migration, /delivery_key text PRIMARY KEY CHECK \(delivery_key ~ '\^\[0-9a-f\]\{64\}\$'\)/u);
  assert.match(migration, /outbox_id uuid NOT NULL UNIQUE REFERENCES public\.email_outbox\(id\)/u);
  assert.match(migration, /payload_digest text NOT NULL/u);
  assert.match(migration, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\(p_key, 0\)\)/u);
  assert.match(migration, /'status', 'conflict'/u);
  assert.match(migration, /'offer-vouchers'[\s\S]*'offer_recipient'/u);
  assert.match(migration, /JOIN public\.email_outbox AS outbox ON outbox\.id = binding\.outbox_id/u);
  assert.match(migration, /binding\.payload_digest = pg_catalog\.encode\(pg_catalog\.sha256/u);
});

test("recipient holds prevent refreshed keys or changed contacts bypassing unresolved sends", () => {
  assert.match(migration, /recipient_id uuid NOT NULL/u);
  assert.match(migration, /rewards_essential_mail_unresolved_recipient_idx/u);
  assert.match(migration, /'rewards-essential-recipient:' \|\| p_entity::text/u);
  assert.match(migration, /binding\.recipient_id = p_entity[\s\S]*binding\.state IN \('queued', 'sending', 'blocked'\)/u);
  assert.match(migration, /outbox\.entity_id = binding\.recipient_id/u);
  for (const state of ["queued", "unknown", "blocked"]) {
    assert.ok(acceptance.includes(`new key bypassed ${state} recipient hold`));
  }
});

test("claims lock both rows, use server time and never recover an uncertain outcome", () => {
  assert.match(migration, /FOR UPDATE OF binding, outbox SKIP LOCKED/u);
  assert.match(migration, /p_only_key text DEFAULT NULL, p_limit integer DEFAULT 25/u);
  assert.match(migration, /p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25/u);
  assert.match(migration, /outbox\.attempts = 0 AND outbox\.sent_at IS NULL/u);
  assert.match(migration, /binding\.created_at >= p_cutoff/u);
  assert.match(migration, /outbox\.created_at >= p_cutoff/u);
  assert.match(migration, /outbox\.scheduled_for <= v_now AND outbox\.scheduled_for >= v_now - interval '24 hours'/u);
  assert.match(migration, /SET state = 'sending', claim_token = v_token/u);
  assert.match(migration, /SET status = 'sending', attempts = 1/u);
  assert.doesNotMatch(migration, /SET (state|status) = 'queued'|p_stuck_before|messaging_claim_due\(/u);
});

test("essential claims block hard/unknown delivery suppression, not marketing-only opt-out", () => {
  assert.match(migration, /NOT EXISTS \(SELECT 1 FROM public\.email_suppressions AS suppression/u);
  assert.match(migration, /suppression\.reason IS DISTINCT FROM 'unsubscribe'/u);
  assert.doesNotMatch(migration, /FROM accqui_runtime\.marketing_email_suppressions/u);
  assert.match(acceptance, /hard versus marketing-only suppression mismatch/u);
});

test("settlement validates the exact nonce and stores only fixed failure classifications", () => {
  assert.match(migration, /v_binding\.claim_token IS DISTINCT FROM p_token/u);
  assert.match(migration, /p_outcome NOT IN \('sent', 'blocked'\)/u);
  assert.match(migration, /p_outcome = 'blocked' AND p_provider_id IS NOT NULL/u);
  assert.match(migration, /'reconciliation_required'/u);
  assert.match(migration, /INSERT INTO public\.email_sends/u);
  assert.match(migration, /WHERE outbox\.id = v_binding\.outbox_id/u);
  assert.match(migration, /WHERE binding\.outbox_id = v_binding\.outbox_id AND binding\.claim_token = p_token/u);
  assert.doesNotMatch(migration, /EXCEPTION WHEN|RAISE NOTICE|RAISE LOG|RAISE WARNING/u);
});

test("audit is aggregate-only and cannot mutate or expose message data", () => {
  const audit = migration.split("CREATE FUNCTION accqui_runtime.messaging_rewards_essential_audit")[1]
    .split("$function$;")[0];
  for (const key of ["queued", "sending", "sent", "blocked", "stale"]) {
    assert.ok(audit.includes(`'${key}', pg_catalog.count(*)`));
  }
  assert.doesNotMatch(audit, /INSERT|UPDATE|DELETE|to_email|entity_id|provider_message_id|payload_digest/u);
});

test("acceptance is rollback-only, fixture-bound and includes excluded-queue and replay tests", () => {
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  assert.doesNotMatch(acceptance, /COMMIT;|CREATE OR REPLACE|ALTER TABLE public\.|messaging_claim_due\(/u);
  assert.match(acceptance, /historical Careers or marketing fixture changed/u);
  assert.match(acceptance, /same-key payload conflict was admitted/u);
  assert.match(acceptance, /unknown sending outcome was retried/u);
  assert.match(acceptance, /wrong nonce settled/u);
  assert.match(acceptance, /runtime is not execute-only/u);
  assert.match(acceptance, /stale row admitted by relaxed cutoff/u);
  assert.doesNotMatch(acceptance, /essential_claim\([^,;]*,\s*NULL\s*[,)]/u);
});

// Optional real PostgreSQL acceptance. Only a new, explicitly selected loopback
// instance is admitted; no DATABASE_URL, cloud credential or production fallback.
const enabled = process.env.REWARDS_ESSENTIAL_MAIL_LOCAL_POSTGRES === "1";
const port = process.env.REWARDS_ESSENTIAL_MAIL_LOCAL_PORT;
const ownershipOption = process.env.REWARDS_ESSENTIAL_MAIL_TEST_OWNERSHIP;
if (ownershipOption !== undefined && ownershipOption !== "staging-split") {
  throw new Error("Expected absent or exact staging-split local ownership fixture.");
}
const ownership = ownershipOption ?? "direct";
if (enabled && (!/^[1-9]\d{0,4}$/u.test(port ?? "") || Number(port) > 65535)) {
  throw new Error("Expected disposable loopback PostgreSQL port.");
}
const migrationRole = "accqui-platform-migrate-stg@accqui-rewards-production.iam";
const productionMigrationRole = "accqui-platform-migrate-prod@accqui-rewards-production.iam";
const runtimeRole = "accqui-platform-runtime-stg@accqui-rewards-production.iam";
const productionRuntimeRole = "accqui-platform-runtime-prod@accqui-rewards-production.iam";
const schemaOwnerRole = "accqui-platform-schema-owner-stg";
const sharedTables = ["email_outbox", "email_sends", "email_suppressions", "email_template_overrides", "notifications"];
const tableList = sharedTables.map((name) => `'${name}'`).join(",");
const stripPsql = (sql) => sql.replace(/^\\set ON_ERROR_STOP on\s*/u, "");
const invalid = (error) => error.code === "22023";
const denied = (error) => error.code === "42501";
const futureCutoff = () => new Date(Date.now() + 86400000);
const cutoff = () => new Date(Date.now() - 60000);
const key = () => digest(randomUUID());

describe(`Rewards essential mail: disposable PG17, ${ownership} ownership, actual restricted identities`, { skip: !enabled }, () => {
  let Client;
  let admin, migrator, runtime, productionRuntime, outsider, secondRuntime, locker;
  let sharedBefore;
  const connected = [];
  const localClient = async (user) => {
    const client = new Client({ host: "127.0.0.1", port: Number(port), database: "accqui_platform", user });
    connected.push(client);
    await client.connect();
    return client;
  };
  const sharedSnapshot = async () => ({
    functions: (await admin.query(`SELECT p.proname,pg_get_functiondef(p.oid) AS definition,p.proacl::text AS acl
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='accqui_runtime' AND p.proname NOT LIKE 'messaging_rewards_essential_%'
      ORDER BY p.proname,p.oid`)).rows,
    columns: (await admin.query(`SELECT table_name,column_name,data_type,is_nullable,column_default
      FROM information_schema.columns WHERE table_schema='public'
      AND table_name IN (${tableList}) ORDER BY table_name,ordinal_position`)).rows,
    acl: (await admin.query(`SELECT c.relname,c.relacl::text AS acl,c.relrowsecurity,c.relforcerowsecurity,
      pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN (${tableList}) ORDER BY c.relname`)).rows,
    policies: (await admin.query(`SELECT c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles::text AS roles,
      pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression
      FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN (${tableList}) ORDER BY c.relname,p.polname`)).rows,
    owners: (await admin.query(`SELECT 'schema' AS kind,pg_get_userbyid(nspowner) AS owner
      FROM pg_namespace WHERE nspname='accqui_runtime'
      UNION ALL SELECT 'registry',pg_get_userbyid(relowner)
      FROM pg_class WHERE oid='accqui_runtime.schema_migrations'::regclass ORDER BY kind`)).rows,
  });
  const enqueue = async (deliveryKey, entity = randomUUID(), vars = { synthetic: "TEST" },
    recipient = "test@example.invalid", client = runtime) => (await client.query(
    "SELECT accqui_runtime.messaging_rewards_essential_enqueue($1,$2,$3,$4,$5) AS result",
    [deliveryKey, entity, recipient, vars === null ? null : JSON.stringify(vars), cutoff()])).rows[0].result;
  const claim = async (deliveryKey, client = runtime, activation = cutoff()) => (await client.query(
    "SELECT * FROM accqui_runtime.messaging_rewards_essential_claim($1,$2,$3)",
    [activation, deliveryKey, 1])).rows;
  const settle = async (row, outcome = "sent", provider = randomUUID(), token = row.claim_token) => (await runtime.query(
    "SELECT accqui_runtime.messaging_rewards_essential_settle($1,$2,$3,$4) AS settled",
    [row.id, token, outcome, provider])).rows[0].settled;

  before(async () => {
    ({ Client } = (await import("pg")).default);
    admin = await localClient("postgres");
    const initial = await admin.query(`SELECT current_database() AS database,
      to_regnamespace('accqui_runtime') AS schema,current_setting('server_version_num')::int AS version`);
    assert.equal(initial.rows[0].database, "accqui_platform");
    assert.equal(initial.rows[0].schema, null, "Refuse any pre-existing instance schema.");
    assert.ok(initial.rows[0].version >= 170000 && initial.rows[0].version < 180000);
    for (const role of [migrationRole, productionMigrationRole, runtimeRole, productionRuntimeRole, "essential_mail_outsider"]) {
      await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    }
    await admin.query(`GRANT CREATE ON SCHEMA public TO "${migrationRole}";
      CREATE SCHEMA accqui_runtime AUTHORIZATION "${migrationRole}";
      REVOKE ALL ON SCHEMA accqui_runtime FROM PUBLIC`);
    migrator = await localClient(migrationRole);
    await migrator.query(`CREATE TABLE accqui_runtime.schema_migrations
      (migration_key text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())`);
    await assert.rejects(migrator.query(stripPsql(migration)), denied);
    await migrator.query("ROLLBACK");
    await migrator.query(stripPsql(readFileSync(new URL("001_messaging_runtime.sql", directory), "utf8")));
    if (ownership === "staging-split") {
      await admin.query(`CREATE ROLE "${schemaOwnerRole}" NOLOGIN NOINHERIT NOSUPERUSER
        NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
        GRANT "${schemaOwnerRole}" TO "${migrationRole}" WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
        ALTER SCHEMA accqui_runtime OWNER TO "${schemaOwnerRole}"`);
      for (const table of sharedTables) {
        await admin.query(`ALTER TABLE public.${table} OWNER TO "${schemaOwnerRole}";
          ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      }
      // Match the observed policy counts without copying live predicates. All
      // synthetic policies deny rows; inherited non-FORCE ownership must be
      // the authority that permits the unchanged SECURITY DEFINER mail flow.
      await admin.query(`CREATE POLICY fixture_suppression ON public.email_suppressions
        TO essential_mail_outsider USING(false) WITH CHECK(false);
        CREATE POLICY fixture_select ON public.email_template_overrides FOR SELECT TO essential_mail_outsider USING(false);
        CREATE POLICY fixture_insert ON public.email_template_overrides FOR INSERT TO essential_mail_outsider WITH CHECK(false);
        CREATE POLICY fixture_update ON public.email_template_overrides FOR UPDATE TO essential_mail_outsider USING(false) WITH CHECK(false);
        CREATE POLICY fixture_delete ON public.email_template_overrides FOR DELETE TO essential_mail_outsider USING(false);
        CREATE POLICY fixture_select ON public.notifications FOR SELECT TO essential_mail_outsider USING(false);
        CREATE POLICY fixture_update ON public.notifications FOR UPDATE TO essential_mail_outsider USING(false) WITH CHECK(false)`);
    }
    sharedBefore = await sharedSnapshot();
    for (const defaultGrant of [
      "GRANT EXECUTE ON FUNCTIONS TO essential_mail_outsider",
      "GRANT SELECT ON TABLES TO essential_mail_outsider",
    ]) {
      await migrator.query(`BEGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA accqui_runtime ${defaultGrant}`);
      await assert.rejects(migrator.query(stripPsql(migration)),
        (error) => denied(error) && error.message === "Rewards essential mail unexpected default grant");
      await migrator.query("ROLLBACK");
      assert.equal((await admin.query("SELECT to_regclass('accqui_runtime.rewards_essential_mail') AS relation")).rows[0].relation, null);
      assert.deepEqual(await sharedSnapshot(), sharedBefore);
    }
    runtime = await localClient(runtimeRole);
    productionRuntime = await localClient(productionRuntimeRole);
    outsider = await localClient("essential_mail_outsider");
    secondRuntime = await localClient(runtimeRole);
    locker = await localClient(migrationRole);
  });
  after(async () => {
    for (const client of connected.reverse()) { try { await client.end(); } catch { /* Synthetic teardown only. */ } }
  });

  // Mutate only the new disposable cluster's fixed catalog objects. The
  // restricted migration's failed transaction is rolled back, every catalog
  // mutation is restored in finally, and the complete foundation is compared.
  const expectedOwner = ownership === "staging-split" ? schemaOwnerRole : migrationRole;
  const runnerRefusesFoundation = async () => {
    try {
      assert.equal((await migrator.query(QUERIES.foundation)).rows[0].owners_match, false,
        "Actual runner foundation query must refuse the same invalid tuple");
    } catch (error) {
      // Revoking effective owner USAGE can deny explicit regclass lookup;
      // this is an actual fail-closed catalog permission refusal, not a grant
      // added merely to keep the malformed fixture queryable.
      if (error.code !== "42501") throw error;
    }
  };
  const catalogRefusal = (name, mutation, restore, splitOnly = false) => {
    it(`refuses ${name} before008 and restores the synthetic foundation`,
      { skip: splitOnly && ownership !== "staging-split" }, async () => {
        try {
          await admin.query(mutation);
          await runnerRefusesFoundation();
          await assert.rejects(migrator.query(stripPsql(migration)), denied);
        } finally {
          await migrator.query("ROLLBACK");
          await admin.query(restore);
        }
        assert.equal((await admin.query("SELECT to_regclass('accqui_runtime.rewards_essential_mail') AS relation")).rows[0].relation, null);
        assert.deepEqual(await sharedSnapshot(), sharedBefore);
        assert.equal((await migrator.query(QUERIES.foundation)).rows[0].owners_match, true);
      });
  };
  for (const table of sharedTables) {
    catalogRefusal(`mixed owner on ${table}`,
      `ALTER TABLE public.${table} OWNER TO essential_mail_outsider`,
      `ALTER TABLE public.${table} OWNER TO "${expectedOwner}"`);
    catalogRefusal(`FORCE RLS on ${table}`,
      `ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`,
      `ALTER TABLE public.${table} NO FORCE ROW LEVEL SECURITY`);
  }
  catalogRefusal("non-migrator registry owner",
    "ALTER TABLE accqui_runtime.schema_migrations OWNER TO essential_mail_outsider",
    `ALTER TABLE accqui_runtime.schema_migrations OWNER TO "${migrationRole}"`);
  catalogRefusal("arbitrary schema owner",
    "ALTER SCHEMA accqui_runtime OWNER TO essential_mail_outsider",
    `ALTER SCHEMA accqui_runtime OWNER TO "${expectedOwner}"`);
  catalogRefusal("non-table registry in split model",
    `ALTER TABLE accqui_runtime.schema_migrations RENAME TO fixture_schema_migrations;
      CREATE VIEW accqui_runtime.schema_migrations AS SELECT migration_key,applied_at FROM accqui_runtime.fixture_schema_migrations;
      ALTER VIEW accqui_runtime.schema_migrations OWNER TO "${migrationRole}"`,
    "DROP VIEW accqui_runtime.schema_migrations; ALTER TABLE accqui_runtime.fixture_schema_migrations RENAME TO schema_migrations", true);
  catalogRefusal("absent staging runtime in split model",
    `ALTER ROLE "${runtimeRole}" RENAME TO essential_mail_runtime_fixture_saved`,
    `ALTER ROLE essential_mail_runtime_fixture_saved RENAME TO "${runtimeRole}"`, true);
  for (const [attribute, reset] of [
    ["LOGIN", "NOLOGIN"], ["INHERIT", "NOINHERIT"], ["SUPERUSER", "NOSUPERUSER"],
    ["BYPASSRLS", "NOBYPASSRLS"], ["CREATEDB", "NOCREATEDB"],
    ["CREATEROLE", "NOCREATEROLE"], ["REPLICATION", "NOREPLICATION"],
  ]) {
    catalogRefusal(`split owner ${attribute}`,
      `ALTER ROLE "${schemaOwnerRole}" ${attribute}`,
      `ALTER ROLE "${schemaOwnerRole}" ${reset}`, true);
  }
  for (const options of ["INHERIT FALSE, SET FALSE, ADMIN FALSE", "INHERIT TRUE, SET TRUE, ADMIN FALSE", "INHERIT TRUE, SET FALSE, ADMIN TRUE"]) {
    catalogRefusal(`split membership ${options}`,
      `GRANT "${schemaOwnerRole}" TO "${migrationRole}" WITH ${options}`,
      `GRANT "${schemaOwnerRole}" TO "${migrationRole}" WITH INHERIT TRUE, SET FALSE, ADMIN FALSE`, true);
  }
  catalogRefusal("missing split membership",
    `REVOKE "${schemaOwnerRole}" FROM "${migrationRole}"`,
    `GRANT "${schemaOwnerRole}" TO "${migrationRole}" WITH INHERIT TRUE, SET FALSE, ADMIN FALSE`, true);
  catalogRefusal("split owner parent membership",
    `GRANT essential_mail_outsider TO "${schemaOwnerRole}" WITH INHERIT FALSE, SET FALSE, ADMIN FALSE`,
    `REVOKE essential_mail_outsider FROM "${schemaOwnerRole}"`, true);
  catalogRefusal("indirect SET capability despite exact direct split edge",
    `GRANT "${schemaOwnerRole}" TO essential_mail_outsider WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
      GRANT essential_mail_outsider TO "${migrationRole}" WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`,
    `REVOKE essential_mail_outsider FROM "${migrationRole}";
      REVOKE "${schemaOwnerRole}" FROM essential_mail_outsider`, true);
  for (const role of [runtimeRole, productionRuntimeRole]) {
    catalogRefusal(`${role} privileged attribute`,
      `ALTER ROLE "${role}" BYPASSRLS`,
      `ALTER ROLE "${role}" NOBYPASSRLS`);
    catalogRefusal(`${role} inherited privileged role`,
      `ALTER ROLE essential_mail_outsider BYPASSRLS;
        GRANT essential_mail_outsider TO "${role}" WITH INHERIT FALSE, SET FALSE, ADMIN FALSE`,
      `REVOKE essential_mail_outsider FROM "${role}";
        ALTER ROLE essential_mail_outsider NOBYPASSRLS`);
    for (const table of ["email_outbox", "email_sends"]) {
      catalogRefusal(`${role} direct ${table} grant`,
        `GRANT SELECT ON TABLE public.${table} TO "${role}"`,
        `REVOKE SELECT ON TABLE public.${table} FROM "${role}"`);
    }
    catalogRefusal(`${role} migration membership`,
      `GRANT "${migrationRole}" TO "${role}" WITH INHERIT FALSE, SET FALSE, ADMIN FALSE`,
      `REVOKE "${migrationRole}" FROM "${role}"`);
    catalogRefusal(`${role} split owner membership`,
      `GRANT "${schemaOwnerRole}" TO "${role}" WITH INHERIT FALSE, SET FALSE, ADMIN FALSE`,
      `REVOKE "${schemaOwnerRole}" FROM "${role}"`, true);
  }
  catalogRefusal("disabled RLS in split foundation",
    "ALTER TABLE public.email_outbox DISABLE ROW LEVEL SECURITY",
    "ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY", true);

  it("refuses the staging split tuple for the production IAM actor", { skip: ownership !== "staging-split" }, async () => {
    const productionActor = await localClient(productionMigrationRole);
    try {
      await admin.query(`ALTER TABLE accqui_runtime.schema_migrations OWNER TO "${productionMigrationRole}";
        GRANT "${schemaOwnerRole}" TO "${productionMigrationRole}" WITH INHERIT TRUE, SET FALSE, ADMIN FALSE`);
      assert.equal((await productionActor.query(QUERIES.foundation)).rows[0].owners_match, false);
      await assert.rejects(productionActor.query(stripPsql(migration)), denied);
    } finally {
      await productionActor.query("ROLLBACK");
      await admin.query(`ALTER TABLE accqui_runtime.schema_migrations OWNER TO "${migrationRole}";
        REVOKE "${schemaOwnerRole}" FROM "${productionMigrationRole}"`);
    }
    assert.equal((await admin.query("SELECT to_regclass('accqui_runtime.rewards_essential_mail') AS relation")).rows[0].relation, null);
    assert.deepEqual(await sharedSnapshot(), sharedBefore);
    assert.equal((await migrator.query(QUERIES.foundation)).rows[0].owners_match, true);
  });

  it("proves the exact fixture owner and non-FORCE RLS capability before008", async () => {
    const foundation = (await migrator.query(QUERIES.foundation)).rows[0];
    assert.deepEqual(foundation, { schema_exists: true, registry_exists: true, foundation_tables: 5, owners_match: true });
    if (ownership === "staging-split") {
      assert.deepEqual((await migrator.query(`SELECT
        pg_has_role(current_user,'${schemaOwnerRole}','USAGE') AS usage,
        pg_has_role(current_user,'${schemaOwnerRole}','SET') AS can_set`)).rows,
      [{ usage: true, can_set: false }]);
      const frontier = (await admin.query(`SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid=c.oid) AS policies
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname IN (${tableList}) ORDER BY c.relname`)).rows;
      assert.deepEqual(frontier, sharedTables.map((name, index) => ({ relname: name, relrowsecurity: true,
        relforcerowsecurity: false, policies: [0, 0, 1, 4, 2][index] })));
    }
  });

  it("applies v1 once without changing any shared schema, function or ACL", async () => {
    await migrator.query(stripPsql(migration));
    assert.deepEqual(await sharedSnapshot(), sharedBefore);
    assert.deepEqual((await migrator.query(QUERIES.objects)).rows,
      [{ relations: 5, routines: 4 }]);
    assert.deepEqual((await migrator.query("SELECT migration_key FROM accqui_runtime.schema_migrations ORDER BY migration_key")).rows,
      [{ migration_key: "messaging/001_messaging_runtime" }, { migration_key: "messaging/008_rewards_essential_mail" }]);
    await assert.rejects(migrator.query(stripPsql(migration)), (error) => error.code === "55000");
    await migrator.query("ROLLBACK");
    assert.deepEqual(await sharedSnapshot(), sharedBefore);
  });

  it("runs the rollback-only matrix twice and retains no fixture rows", async () => {
    const counts = async () => (await migrator.query(`SELECT
      (SELECT count(*)::int FROM public.email_outbox) AS outbox,
      (SELECT count(*)::int FROM public.email_sends) AS sends,
      (SELECT count(*)::int FROM accqui_runtime.rewards_essential_mail) AS bindings`)).rows;
    const baseline = await counts();
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await migrator.query(stripPsql(acceptance)); }
      finally { await migrator.query("ROLLBACK"); }
      assert.deepEqual(await counts(), baseline);
    }
  });

  it("denies direct tables, outsider functions and unsafe actor application", async () => {
    for (const client of [runtime, productionRuntime]) {
      for (const relation of ["public.email_outbox", "public.email_sends", "accqui_runtime.rewards_essential_mail"]) {
        await assert.rejects(client.query(`SELECT * FROM ${relation}`), denied);
        await assert.rejects(client.query(`DELETE FROM ${relation}`), denied);
      }
      assert.deepEqual((await client.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows,
        [{ rolsuper: false, rolbypassrls: false }]);
      await assert.rejects(client.query(stripPsql(migration)), denied);
      await client.query("ROLLBACK");
    }
    await assert.rejects(outsider.query("SELECT accqui_runtime.messaging_rewards_essential_audit($1)", [cutoff()]), denied);
    await assert.rejects(admin.query(stripPsql(migration)), denied);
    await admin.query("ROLLBACK");
    const wrongOwner = await localClient(productionMigrationRole);
    await assert.rejects(wrongOwner.query(stripPsql(migration)), denied);
    await wrongOwner.query("ROLLBACK");
  });

  it("has FORCE RLS and exactly four private definer routines owned by the migrator", async () => {
    const relation = (await admin.query(`SELECT relrowsecurity,relforcerowsecurity
      FROM pg_class WHERE oid='accqui_runtime.rewards_essential_mail'::regclass`)).rows[0];
    assert.deepEqual(relation, { relrowsecurity: true, relforcerowsecurity: true });
    const routines = (await admin.query(`SELECT proname,prosecdef,proconfig,pg_get_userbyid(proowner) AS owner
      FROM pg_proc WHERE proname LIKE 'messaging_rewards_essential_%' ORDER BY proname`)).rows;
    assert.equal(routines.length, 4);
    for (const row of routines) {
      assert.equal(row.prosecdef, true);
      assert.ok(row.proconfig.includes('search_path=""'));
      assert.equal(row.owner, migrationRole);
    }
  });

  it("enqueues atomically and returns the same status for concurrent normalized replays", async () => {
    const deliveryKey = key(), entity = randomUUID();
    const [a, b] = await Promise.all([
      enqueue(deliveryKey, entity, { synthetic: "TEST" }, "  Test@Example.Invalid  "),
      enqueue(deliveryKey, entity, { synthetic: "TEST" }, "test@example.invalid", secondRuntime),
    ]);
    assert.deepEqual(a, b);
    assert.equal(a.status, "queued");
    assert.equal((await migrator.query("SELECT count(*)::int AS n FROM accqui_runtime.rewards_essential_mail WHERE delivery_key=$1", [deliveryKey])).rows[0].n, 1);
    for (const [recipient, suppliedEntity, vars] of [
      ["other@example.invalid", entity, { synthetic: "TEST" }],
      ["test@example.invalid", randomUUID(), { synthetic: "TEST" }],
      ["test@example.invalid", entity, { changed: true }],
    ]) assert.deepEqual(await enqueue(deliveryKey, suppliedEntity, vars, recipient), { status: "conflict" });
  });

  it("claims once under concurrent dispatch and rejects replay and wrong nonce", async () => {
    const deliveryKey = key();
    await enqueue(deliveryKey);
    const [a, b] = await Promise.all([claim(deliveryKey), claim(deliveryKey, secondRuntime)]);
    assert.equal(a.length + b.length, 1);
    const row = [...a, ...b][0];
    assert.equal(row.attempts, 1);
    assert.deepEqual(await claim(deliveryKey), []);
    assert.equal(await settle(row, "sent", "synthetic-provider", randomUUID()), false);
    assert.equal(await settle(row, "sent", "synthetic-provider"), true);
    assert.equal(await settle(row, "sent", "synthetic-provider"), false);
    assert.deepEqual(await claim(deliveryKey), []);
  });

  it("serializes different keys for one recipient and holds queued, sending and blocked outcomes", async () => {
    const entity = randomUUID(), firstKey = key(), secondKey = key();
    const results = await Promise.all([
      enqueue(firstKey, entity), enqueue(secondKey, entity, { changed: true }, "corrected@example.invalid", secondRuntime),
    ]);
    assert.equal(results.filter((item) => item.status === "queued").length, 1);
    assert.equal(results.filter((item) => item.status === "blocked").length, 1);
    const winner = results[0].status === "queued" ? firstKey : secondKey;
    assert.equal((await enqueue(key(), entity, { changed: true })).status, "blocked");
    const [row] = await claim(winner);
    assert.ok(row);
    assert.equal((await enqueue(key(), entity, { changed: true })).status, "blocked");
    assert.equal(await settle(row, "blocked", null), true);
    assert.equal((await enqueue(key(), entity, { changed: true }, "another@example.invalid")).status, "blocked");
    assert.equal((await migrator.query("SELECT count(*)::int AS n FROM accqui_runtime.rewards_essential_mail WHERE recipient_id=$1", [entity])).rows[0].n, 1);
    assert.equal((await enqueue(key(), randomUUID())).status, "queued", "Another recipient remains independent");
  });

  it("admits an explicit fresh occurrence after confirmed settlement, preserving the original sent receipt", async () => {
    const entity = randomUUID(), firstKey = key();
    await enqueue(firstKey, entity);
    const [row] = await claim(firstKey);
    assert.equal(await settle(row, "sent", "confirmed-original"), true);
    assert.equal((await enqueue(key(), entity, { changed: true }, "corrected@example.invalid")).status, "queued");
    assert.equal((await enqueue(firstKey, entity)).status, "sent");
  });

  it("skips a locked outbox or companion without waiting or mutating it", async () => {
    for (const relation of ["public.email_outbox", "accqui_runtime.rewards_essential_mail"]) {
      const deliveryKey = key();
      const queued = await enqueue(deliveryKey);
      await locker.query("BEGIN");
      try {
        await locker.query(`SELECT 1 FROM ${relation} WHERE ${relation.startsWith("public.") ? "id" : "outbox_id"}=$1 FOR UPDATE`, [queued.id]);
        await runtime.query("SET statement_timeout='1s'");
        assert.deepEqual(await claim(deliveryKey), []);
      } finally {
        await locker.query("ROLLBACK");
        await runtime.query("RESET statement_timeout");
      }
      assert.equal((await claim(deliveryKey)).length, 1);
    }
  });

  it("keeps a failed bookkeeping transaction sending, with no send log or recovery", async () => {
    const deliveryKey = key(), entity = randomUUID();
    await enqueue(deliveryKey, entity);
    const [row] = await claim(deliveryKey);
    await locker.query("BEGIN");
    try {
      await locker.query("LOCK TABLE public.email_sends IN ACCESS EXCLUSIVE MODE");
      await runtime.query("SET lock_timeout='25ms'");
      await assert.rejects(settle(row), (error) => error.code === "55P03");
    } finally {
      await locker.query("ROLLBACK");
      await runtime.query("RESET lock_timeout");
    }
    assert.equal((await migrator.query("SELECT state FROM accqui_runtime.rewards_essential_mail WHERE outbox_id=$1", [row.id])).rows[0].state, "sending");
    assert.equal((await migrator.query("SELECT count(*)::int AS n FROM public.email_sends WHERE entity_id=$1", [entity])).rows[0].n, 0);
    assert.deepEqual(await claim(deliveryKey), []);
    assert.equal((await enqueue(deliveryKey, entity)).status, "sending");
  });

  it("refuses future, already-attempted, already-sent and wrong-provenance bindings", async () => {
    for (const [name, update] of [
      ["futureCreated", "created_at=clock_timestamp()+interval '1 day'"],
      ["futureScheduled", "scheduled_for=clock_timestamp()+interval '1 day'"],
      ["alreadyAttempted", "attempts=1"],
      ["alreadySent", "sent_at=clock_timestamp()"],
      ["wrongProvenance", "entity_type='waitlist'"],
    ]) {
      const deliveryKey = key(), entity = randomUUID();
      const queued = await enqueue(deliveryKey, entity);
      await migrator.query(`UPDATE public.email_outbox SET ${update} WHERE id=$1`, [queued.id]);
      if (name === "futureCreated") {
        await migrator.query(`UPDATE accqui_runtime.rewards_essential_mail
          SET created_at=(SELECT created_at FROM public.email_outbox WHERE id=$1) WHERE outbox_id=$1`, [queued.id]);
      }
      assert.deepEqual(await claim(deliveryKey), [], name);
      assert.equal((await migrator.query("SELECT state FROM accqui_runtime.rewards_essential_mail WHERE outbox_id=$1", [queued.id])).rows[0].state, "queued");
    }
  });

  it("blocks hard/unknown suppressions but admits the exact legacy marketing unsubscribe", async () => {
    for (const reason of ["hard_bounce", "complaint", "unknown", "Unsubscribe", "unsubscribe"]) {
      const deliveryKey = key(), recipient = `${randomUUID()}@example.invalid`;
      const queued = await enqueue(deliveryKey, randomUUID(), { synthetic: "TEST" }, recipient);
      await migrator.query("INSERT INTO public.email_suppressions(email,reason,source) VALUES ($1,$2,'synthetic-test')", [recipient, reason]);
      const rows = await claim(deliveryKey);
      assert.equal(rows.length, reason === "unsubscribe" ? 1 : 0, reason);
      if (reason !== "unsubscribe") {
        assert.equal((await migrator.query("SELECT attempts FROM public.email_outbox WHERE id=$1", [queued.id])).rows[0].attempts, 0);
      }
    }
  });

  it("rejects nulls, invalid timestamps, unbounded keys and raw provider errors safely", async () => {
    for (const activation of [null, "infinity", "-infinity", futureCutoff()]) {
      await assert.rejects(runtime.query("SELECT accqui_runtime.messaging_rewards_essential_audit($1)", [activation]), invalid);
      await assert.rejects(claim(key(), runtime, activation), invalid);
    }
    for (const limit of [null, 0, -1, 26]) {
      await assert.rejects(runtime.query("SELECT * FROM accqui_runtime.messaging_rewards_essential_claim($1,$2,$3)", [cutoff(), key(), limit]), invalid);
    }
    for (const vars of [null, [], "string", { huge: "a".repeat(65537) }]) {
      await assert.rejects(enqueue(key(), randomUUID(), vars), invalid);
    }
    for (const provider of [null, "", "contains space", "a".repeat(129), "raw\nerror"]) {
      await assert.rejects(runtime.query("SELECT accqui_runtime.messaging_rewards_essential_settle($1,$2,$3,$4)",
        [randomUUID(), randomUUID(), "sent", provider]), (error) => invalid(error) && error.message === "invalid Rewards essential settlement");
    }
  });

  it("audit is counts only and never logs or changes uncertain rows", async () => {
    const beforeRows = (await migrator.query("SELECT state,claim_token,outbox_id FROM accqui_runtime.rewards_essential_mail ORDER BY delivery_key")).rows;
    const result = (await runtime.query("SELECT accqui_runtime.messaging_rewards_essential_audit($1) AS result", [cutoff()])).rows[0].result;
    assert.deepEqual(Object.keys(result).sort(), ["blocked", "queued", "sending", "sent", "stale"]);
    assert.ok(Object.values(result).every((value) => Number.isSafeInteger(value) && value >= 0));
    assert.deepEqual((await migrator.query("SELECT state,claim_token,outbox_id FROM accqui_runtime.rewards_essential_mail ORDER BY delivery_key")).rows, beforeRows);
    assert.deepEqual(await sharedSnapshot(), sharedBefore);
  });
});
