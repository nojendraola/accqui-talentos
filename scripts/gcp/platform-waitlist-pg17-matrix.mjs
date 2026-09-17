#!/usr/bin/env node

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const databaseUrl = process.env.ACCQUI_WAITLIST_ACCEPTANCE_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("Missing ACCQUI_WAITLIST_ACCEPTANCE_DATABASE_URL.");
}

const pool = new pg.Pool({
  connectionString: databaseUrl,
  max: 25,
  connectionTimeoutMillis: 10_000,
  query_timeout: 15_000,
  statement_timeout: 10_000,
  lock_timeout: 5_000,
  application_name: "accqui-waitlist-acceptance",
});

const marker = randomUUID().replaceAll("-", "").slice(0, 16);
const email = (caseName) => `accqui-${marker}-${caseName}@example.invalid`;

async function join({
  targetEmail,
  giveaway = null,
  source = "gcp-acceptance",
}) {
  const { rows } = await pool.query(
    `SELECT accqui_runtime.join_waitlist(
      $1::text, $2::text, $3::text, $4::text, $5::text,
      $6::text, $7::text, $8::text, $9::text, $10::boolean
    ) AS outcome`,
    [
      targetEmail,
      "London",
      source,
      "accqui-acceptance",
      "https://accqui.invalid/acceptance",
      giveaway?.fullName ?? null,
      giveaway?.postcode ?? null,
      giveaway?.address ?? null,
      giveaway?.instagramHandle ?? null,
      giveaway !== null,
    ],
  );
  return rows[0]?.outcome;
}

const giveaway = (index = 0) => ({
  fullName: `Acceptance Renter ${index}`,
  postcode: "SW1A 1AA",
  address: `${index + 1} Acceptance Street, London`,
  instagramHandle: `accqui.test.${index}`,
});

async function row(targetEmail) {
  const { rows } = await pool.query(
    `SELECT id, email, source, user_agent, referrer, created_at, city,
            full_name, address, postcode, instagram_handle,
            instagram_verification_status
       FROM public.waitlist
      WHERE lower(email) = lower($1)`,
    [targetEmail],
  );
  return rows[0];
}

function counts(outcomes) {
  return outcomes.reduce((result, outcome) => {
    result[outcome] = (result[outcome] ?? 0) + 1;
    return result;
  }, {});
}

async function run() {
  const runtimeRole =
    "accqui-platform-runtime-stg@accqui-rewards-production.iam";
  const { rows: privilegeRows } = await pool.query(
    `SELECT
       has_schema_privilege($1, 'accqui_runtime', 'USAGE') AS schema_usage,
       has_function_privilege(
         $1,
         'accqui_runtime.join_waitlist(text,text,text,text,text,text,text,text,text,boolean)',
         'EXECUTE'
       ) AS function_execute,
       has_table_privilege($1, 'public.waitlist', 'SELECT') AS table_select,
       has_table_privilege($1, 'public.waitlist', 'INSERT') AS table_insert,
       has_table_privilege($1, 'public.waitlist', 'UPDATE') AS table_update,
       has_table_privilege($1, 'public.waitlist', 'DELETE') AS table_delete`,
    [runtimeRole],
  );
  assert.deepEqual(privilegeRows[0], {
    schema_usage: true,
    function_execute: true,
    table_select: false,
    table_insert: false,
    table_update: false,
    table_delete: false,
  });

  const runtimeClient = await pool.connect();
  try {
    await runtimeClient.query("BEGIN");
    await runtimeClient.query(
      `SET LOCAL ROLE "accqui-platform-runtime-stg@accqui-rewards-production.iam"`,
    );
    const { rows } = await runtimeClient.query(
      `SELECT accqui_runtime.join_waitlist(
        $1, 'London', 'gcp-acceptance', NULL, NULL,
        NULL, NULL, NULL, NULL, false
      ) AS outcome`,
      [email("runtime-role")],
    );
    assert.equal(rows[0]?.outcome, "created");
    await assert.rejects(
      runtimeClient.query("SELECT email FROM public.waitlist LIMIT 1"),
      (error) => error?.code === "42501",
    );
  } finally {
    await runtimeClient.query("ROLLBACK");
    runtimeClient.release();
  }

  const plainEmail = email("plain");
  assert.equal(await join({ targetEmail: plainEmail }), "created");
  const plainBefore = await row(plainEmail);
  assert.equal(
    await join({ targetEmail: plainEmail.toUpperCase() }),
    "already_exists",
  );
  assert.deepEqual(await row(plainEmail), plainBefore);

  const freshGiveawayEmail = email("fresh-giveaway");
  assert.equal(
    await join({ targetEmail: freshGiveawayEmail, giveaway: giveaway(1) }),
    "created",
  );
  assert.equal(
    await join({ targetEmail: freshGiveawayEmail, giveaway: giveaway(2) }),
    "already_exists",
  );
  const freshGiveawayRow = await row(freshGiveawayEmail);
  assert.equal(freshGiveawayRow.instagram_handle, "accqui.test.1");
  assert.equal(freshGiveawayRow.instagram_verification_status, "pending");

  const completionEmail = email("completion");
  assert.equal(await join({ targetEmail: completionEmail }), "created");
  assert.equal(
    await join({ targetEmail: completionEmail, giveaway: giveaway(3) }),
    "giveaway_completed",
  );
  assert.equal(
    await join({ targetEmail: completionEmail, giveaway: giveaway(4) }),
    "already_exists",
  );

  const verifiedEmail = email("verified");
  await pool.query(
    `INSERT INTO public.waitlist (
       email, source, instagram_handle, instagram_verification_status
     ) VALUES ($1, 'gcp-acceptance', 'verified.original', 'verified')`,
    [verifiedEmail],
  );
  assert.equal(
    await join({ targetEmail: verifiedEmail, giveaway: giveaway(5) }),
    "already_exists",
  );
  const verifiedRow = await row(verifiedEmail);
  assert.equal(verifiedRow.instagram_handle, "verified.original");
  assert.equal(verifiedRow.instagram_verification_status, "verified");
  assert.equal(verifiedRow.full_name, "Acceptance Renter 5");

  const concurrentPlainEmail = email("concurrent-plain");
  const concurrentPlain = await Promise.all(
    Array.from({ length: 100 }, () =>
      join({ targetEmail: concurrentPlainEmail }),
    ),
  );
  assert.deepEqual(counts(concurrentPlain), {
    created: 1,
    already_exists: 99,
  });

  const concurrentCompletionEmail = email("concurrent-completion");
  assert.equal(await join({ targetEmail: concurrentCompletionEmail }), "created");
  const concurrentCompletion = await Promise.all(
    Array.from({ length: 100 }, (_, index) =>
      join({
        targetEmail: concurrentCompletionEmail,
        giveaway: giveaway(index + 10),
      }),
    ),
  );
  assert.deepEqual(counts(concurrentCompletion), {
    giveaway_completed: 1,
    already_exists: 99,
  });

  const mixedEmail = email("mixed");
  const mixed = await Promise.all(
    Array.from({ length: 100 }, (_, index) =>
      index % 2 === 0
        ? join({ targetEmail: mixedEmail })
        : join({ targetEmail: mixedEmail, giveaway: giveaway(index + 200) }),
    ),
  );
  const mixedCounts = counts(mixed);
  assert.equal(mixedCounts.created, 1);
  assert.ok((mixedCounts.giveaway_completed ?? 0) <= 1);
  assert.equal(
    (mixedCounts.created ?? 0) +
      (mixedCounts.giveaway_completed ?? 0) +
      (mixedCounts.already_exists ?? 0),
    100,
  );
  assert.ok((await row(mixedEmail)).instagram_handle);

  const { rows: duplicateRows } = await pool.query(
    `SELECT lower(email) AS normalised_email, count(*)::integer AS count
       FROM public.waitlist
      WHERE email LIKE $1
      GROUP BY lower(email)
     HAVING count(*) > 1`,
    [`accqui-${marker}-%`],
  );
  assert.deepEqual(duplicateRows, []);

  return {
    cases: 8,
    concurrentAttempts: 300,
    duplicateNormalisedEmails: 0,
    runtimeDirectTablePrivileges: 0,
    result: "pass",
  };
}

try {
  const result = await run();
  console.log(JSON.stringify(result));
} finally {
  if (process.env.ACCQUI_WAITLIST_ACCEPTANCE_KEEP_ROWS !== "true") {
    await pool.query("DELETE FROM public.waitlist WHERE email LIKE $1", [
      `accqui-${marker}-%`,
    ]);
  }
  await pool.end();
}
