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
    `SELECT * FROM accqui_runtime.join_waitlist_with_welcome(
      $1::text, $2::text, $3::text, $4::text, $5::text,
      $6::text, $7::text, $8::text, $9::text, $10::boolean
    )`,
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
  return {
    outcome: rows[0]?.outcome,
    welcomes: rows.filter((row) => row.welcome_transition_id),
  };
}

async function completeWelcome(transitionId) {
  const { rows } = await pool.query(
    `SELECT accqui_runtime.complete_waitlist_welcome($1::uuid) AS completed`,
    [transitionId],
  );
  return rows[0]?.completed;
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
         'accqui_runtime.join_waitlist_with_welcome(text,text,text,text,text,text,text,text,text,boolean)',
         'EXECUTE'
       ) AS join_execute,
       has_function_privilege(
         $1,
         'accqui_runtime.complete_waitlist_welcome(uuid)',
         'EXECUTE'
       ) AS complete_execute,
       has_function_privilege(
         $1,
         'accqui_runtime.join_waitlist(text,text,text,text,text,text,text,text,text,boolean)',
         'EXECUTE'
       ) AS legacy_join_execute,
       has_table_privilege($1, 'public.waitlist', 'SELECT') AS table_select,
       has_table_privilege($1, 'public.waitlist', 'INSERT') AS table_insert,
       has_table_privilege($1, 'public.waitlist', 'UPDATE') AS table_update,
       has_table_privilege($1, 'public.waitlist', 'DELETE') AS table_delete,
       has_table_privilege(
         $1,
         'accqui_runtime.waitlist_welcome_transitions',
         'SELECT,INSERT,UPDATE,DELETE'
       ) AS outbox_access`,
    [runtimeRole],
  );
  assert.deepEqual(privilegeRows[0], {
    schema_usage: true,
    join_execute: true,
    complete_execute: true,
    legacy_join_execute: false,
    table_select: false,
    table_insert: false,
    table_update: false,
    table_delete: false,
    outbox_access: false,
  });

  const runtimeClient = await pool.connect();
  try {
    await runtimeClient.query("BEGIN");
    await runtimeClient.query(
      `SET LOCAL ROLE "accqui-platform-runtime-stg@accqui-rewards-production.iam"`,
    );
    const { rows } = await runtimeClient.query(
      `SELECT * FROM accqui_runtime.join_waitlist_with_welcome(
        $1, 'London', 'gcp-acceptance', NULL, NULL,
        NULL, NULL, NULL, NULL, false
      )`,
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
  const plainCreated = await join({ targetEmail: plainEmail });
  assert.equal(plainCreated.outcome, "created");
  assert.equal(plainCreated.welcomes.length, 1);
  const plainTransitionId = plainCreated.welcomes[0].welcome_transition_id;
  assert.ok(plainTransitionId);
  const plainBefore = await row(plainEmail);
  assert.equal(
    (await join({ targetEmail: plainEmail.toUpperCase() })).outcome,
    "already_exists",
  );
  assert.equal(
    (await join({ targetEmail: plainEmail })).welcomes[0]
      .welcome_transition_id,
    plainTransitionId,
  );
  assert.equal(await completeWelcome(plainTransitionId), true);
  assert.equal(await completeWelcome(plainTransitionId), true);
  assert.equal(
    (await join({ targetEmail: plainEmail })).welcomes.length,
    0,
  );
  assert.deepEqual(await row(plainEmail), plainBefore);

  const freshGiveawayEmail = email("fresh-giveaway");
  assert.equal(
    (await join({ targetEmail: freshGiveawayEmail, giveaway: giveaway(1) }))
      .outcome,
    "created",
  );
  assert.equal(
    (await join({ targetEmail: freshGiveawayEmail, giveaway: giveaway(2) }))
      .outcome,
    "already_exists",
  );
  const freshGiveawayRow = await row(freshGiveawayEmail);
  assert.equal(freshGiveawayRow.instagram_handle, "accqui.test.1");
  assert.equal(freshGiveawayRow.instagram_verification_status, "pending");

  const completionEmail = email("completion");
  const completionCreated = await join({ targetEmail: completionEmail });
  assert.equal(completionCreated.outcome, "created");
  const completionTransitionId =
    completionCreated.welcomes[0].welcome_transition_id;
  const completionGiveaway = await join({
    targetEmail: completionEmail,
    giveaway: giveaway(3),
  });
  assert.equal(completionGiveaway.outcome, "giveaway_completed");
  assert.equal(completionGiveaway.welcomes.length, 2);
  assert.ok(
    completionGiveaway.welcomes.some(
      (transition) =>
        transition.welcome_transition_id === completionTransitionId,
    ),
  );
  const giveawayTransition = completionGiveaway.welcomes.find(
    (transition) => transition.welcome_giveaway === true,
  );
  assert.ok(giveawayTransition?.welcome_transition_id);
  assert.notEqual(
    giveawayTransition.welcome_transition_id,
    completionTransitionId,
  );
  assert.equal(await completeWelcome(completionTransitionId), true);
  assert.equal(
    await completeWelcome(giveawayTransition.welcome_transition_id),
    true,
  );
  assert.equal(
    (
      await join({
        targetEmail: completionEmail,
        giveaway: giveaway(4),
      })
    ).outcome,
    "already_exists",
  );
  assert.equal(
    (
      await join({
        targetEmail: completionEmail,
        giveaway: giveaway(4),
      })
    ).welcomes.length,
    0,
  );

  const verifiedEmail = email("verified");
  await pool.query(
    `INSERT INTO public.waitlist (
       email, source, instagram_handle, instagram_verification_status
     ) VALUES ($1, 'gcp-acceptance', 'verified.original', 'verified')`,
    [verifiedEmail],
  );
  assert.equal(
    (await join({ targetEmail: verifiedEmail, giveaway: giveaway(5) })).outcome,
    "already_exists",
  );
  const verifiedRow = await row(verifiedEmail);
  assert.equal(verifiedRow.instagram_handle, "verified.original");
  assert.equal(verifiedRow.instagram_verification_status, "verified");
  assert.equal(verifiedRow.full_name, "Acceptance Renter 5");

  const concurrentPlainEmail = email("concurrent-plain");
  const concurrentPlain = await Promise.all(
    Array.from({ length: 100 }, () =>
      join({ targetEmail: concurrentPlainEmail }).then((result) => result.outcome),
    ),
  );
  assert.deepEqual(counts(concurrentPlain), {
    created: 1,
    already_exists: 99,
  });

  const concurrentCompletionEmail = email("concurrent-completion");
  assert.equal(
    (await join({ targetEmail: concurrentCompletionEmail })).outcome,
    "created",
  );
  const concurrentCompletion = await Promise.all(
    Array.from({ length: 100 }, (_, index) =>
      join({
        targetEmail: concurrentCompletionEmail,
        giveaway: giveaway(index + 10),
      }).then((result) => result.outcome),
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
        ? join({ targetEmail: mixedEmail }).then((result) => result.outcome)
        : join({
            targetEmail: mixedEmail,
            giveaway: giveaway(index + 200),
          }).then((result) => result.outcome),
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
    cases: 9,
    concurrentAttempts: 300,
    duplicateNormalisedEmails: 0,
    runtimeDirectTablePrivileges: 0,
    durableWelcomeTransitions: true,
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
