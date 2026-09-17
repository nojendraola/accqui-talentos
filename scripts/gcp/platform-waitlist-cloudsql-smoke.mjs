#!/usr/bin/env node

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg from "pg";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required setting: ${name}`);
  return value;
}

const connector = new Connector();
let pool;
let client;

try {
  const instanceConnectionName = required("ACCQUI_PLATFORM_SQL_INSTANCE");
  const database = required("ACCQUI_PLATFORM_SQL_DATABASE");
  const user = required("ACCQUI_PLATFORM_SQL_USER").replace(
    /\.gserviceaccount\.com$/u,
    "",
  );
  const clientOptions = await connector.getOptions({
    instanceConnectionName,
    ipType: IpAddressTypes.PRIVATE,
    authType: AuthTypes.IAM,
  });
  pool = new pg.Pool({
    ...clientOptions,
    user,
    database,
    max: 1,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
    statement_timeout: 10_000,
    lock_timeout: 5_000,
    application_name: "accqui-waitlist-runtime-smoke",
  });
  client = await pool.connect();
  await client.query("BEGIN");

  const { rows: privilegeRows } = await client.query(
    `SELECT
       current_user AS current_user,
       has_schema_privilege(current_user, 'accqui_runtime', 'USAGE') AS schema_usage,
       has_function_privilege(
         current_user,
         'accqui_runtime.join_waitlist_with_welcome(text,text,text,text,text,text,text,text,text,boolean)',
         'EXECUTE'
       ) AS join_execute,
       has_function_privilege(
         current_user,
         'accqui_runtime.complete_waitlist_welcome(uuid)',
         'EXECUTE'
       ) AS complete_execute,
       has_table_privilege(current_user, 'public.waitlist', 'SELECT') AS table_select,
       has_table_privilege(current_user, 'public.waitlist', 'INSERT') AS table_insert,
       has_table_privilege(current_user, 'public.waitlist', 'UPDATE') AS table_update,
       has_table_privilege(current_user, 'public.waitlist', 'DELETE') AS table_delete,
       has_table_privilege(
         current_user,
         'accqui_runtime.waitlist_welcome_transitions',
         'SELECT,INSERT,UPDATE,DELETE'
       ) AS outbox_access`,
  );
  assert.deepEqual(privilegeRows[0], {
    current_user: user,
    schema_usage: true,
    join_execute: true,
    complete_execute: true,
    table_select: false,
    table_insert: false,
    table_update: false,
    table_delete: false,
    outbox_access: false,
  });

  const targetEmail =
    `accqui-cloud-run-${randomUUID().replaceAll("-", "")}@example.invalid`;
  const join = async (giveaway) => {
    const { rows } = await client.query(
      `SELECT * FROM accqui_runtime.join_waitlist_with_welcome(
        $1::text, 'London', 'gcp-cloud-run-smoke', 'runtime-smoke', NULL,
        $2::text, $3::text, $4::text, $5::text, $6::boolean
      )`,
      giveaway
        ? [
            targetEmail,
            "Runtime Smoke",
            "SW1A 1AA",
            "1 Runtime Smoke Street, London",
            "accqui.runtime.smoke",
            true,
          ]
        : [targetEmail, null, null, null, null, false],
    );
    return rows[0];
  };

  const created = await join(false);
  assert.equal(created.outcome, "created");
  assert.ok(created.welcome_transition_id);

  const pendingReplay = await join(false);
  assert.equal(pendingReplay.outcome, "already_exists");
  assert.equal(
    pendingReplay.welcome_transition_id,
    created.welcome_transition_id,
  );

  const { rows: completedRows } = await client.query(
    `SELECT accqui_runtime.complete_waitlist_welcome($1::uuid) AS completed`,
    [created.welcome_transition_id],
  );
  assert.equal(completedRows[0]?.completed, true);

  const giveaway = await join(true);
  assert.equal(giveaway.outcome, "giveaway_completed");
  assert.ok(giveaway.welcome_transition_id);
  assert.notEqual(
    giveaway.welcome_transition_id,
    created.welcome_transition_id,
  );
  assert.equal((await join(true)).outcome, "already_exists");

  await client.query("ROLLBACK");
  client.release();
  client = undefined;

  console.log(
    JSON.stringify({
      result: "pass",
      privateIamConnection: true,
      executeOnlyRuntime: true,
      outcomes: 4,
      durableWelcomeTransitions: true,
      persistedSyntheticRows: 0,
    }),
  );
} catch (error) {
  if (client) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original error is the actionable failure.
    }
  }
  throw error;
} finally {
  client?.release();
  await pool?.end();
  connector.close();
}
