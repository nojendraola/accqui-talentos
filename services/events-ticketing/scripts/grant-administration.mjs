#!/usr/bin/env node
// Grant or revoke Accqui events administration.
//
// ── WHY THIS IS A SCRIPT AND NOT A SCREEN ──────────────────────────────────
// Somebody has to be the first administrator, and at that moment there is no
// administrator to authorise it. The three usual answers to that are: an
// environment variable naming a member (a standing backdoor that survives every
// deploy), a seeded row in a migration (a grant nobody decided to make, in every
// environment), or an act by whoever already holds database access.
//
// The third is the honest one. Database access is already the highest authority
// in this system — anyone holding it can write any row in it — so bootstrapping
// there adds no power that did not exist, and it leaves a trail.
//
// It also stays the ONLY way afterwards. Migration 013 gives the serving role
// SELECT on `ticketing.administration_grants` and nothing else, so the API
// cannot grant itself administration, and cannot revoke one to lock somebody
// out either. That is a deliberate boundary, not an unfinished screen.
//
// ── WHAT IT WILL NOT DO ────────────────────────────────────────────────────
// It will not look anybody up by email. Events does not own the member registry
// and must not learn to resolve people: Rewards does that, from a session. The
// member reference is supplied, and it must be the durable `accqui:<uuid>` form
// — a development reference such as `dev:local-operator` is refused by the
// database constraint, so a real grant cannot be made for a pretend identity.
//
// Usage:
//   DATABASE_URL=... node scripts/grant-administration.mjs \
//     --member accqui:<uuid> --granted-by "ola@accqui.com"
//   DATABASE_URL=... node scripts/grant-administration.mjs \
//     --member accqui:<uuid> --revoke --granted-by "ola@accqui.com"
//   DATABASE_URL=... node scripts/grant-administration.mjs --list
//
// DATABASE_URL must be the OWNER connection (the one migrations use), not the
// serving role's.

import pg from "pg";

const MEMBER_REF =
  /^accqui:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROLE = "EVENTS_ADMIN";

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const has = (name) => process.argv.includes(`--${name}`);

function usage(problem) {
  console.error(`${problem}

  --member accqui:<uuid>     who the grant is for (required unless --list)
  --granted-by <who>         who decided (required unless --list)
  --revoke                   withdraw an active grant instead of making one
  --list                     show every grant, including revoked ones
`);
  process.exit(2);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) usage("DATABASE_URL is required.");

const client = new pg.Client({ connectionString });
await client.connect();

try {
  if (has("list")) {
    const { rows } = await client.query(`
      select member_ref, role, granted_by, granted_at, revoked_by, revoked_at
        from ticketing.administration_grants
       order by granted_at desc`);
    if (rows.length === 0) {
      console.log("No administration grants. Nobody can administer events.");
    }
    for (const row of rows) {
      console.log(row.revoked_at
        ? `REVOKED  ${row.member_ref}  ${row.role}  by ${row.revoked_by} at ${row.revoked_at.toISOString()}`
        : `ACTIVE   ${row.member_ref}  ${row.role}  by ${row.granted_by} at ${row.granted_at.toISOString()}`);
    }
    process.exit(0);
  }

  const member = argument("member");
  const by = argument("granted-by");
  if (!member || !MEMBER_REF.test(member)) {
    usage("--member must be a durable member reference, accqui:<uuid>.");
  }
  if (!by || by.trim().length < 3) usage("--granted-by is required: somebody decided this.");

  if (has("revoke")) {
    // Revocation is a timestamp, never a delete. Who held what, and when it was
    // taken away, is exactly the question asked after something goes wrong.
    const { rows } = await client.query(`
      update ticketing.administration_grants
         set revoked_by = $3, revoked_at = now()
       where member_ref = $1 and role = $2 and revoked_at is null
       returning id, granted_at`, [member, ROLE, by.trim()]);
    if (rows.length === 0) {
      console.error(`${member} holds no active ${ROLE} grant. Nothing changed.`);
      process.exit(1);
    }
    // Audited in the same place every other privileged act is.
    await client.query(`
      insert into ticketing.audit_events
        (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, safe_payload)
      values ('SYSTEM',$1,'administration.revoke','EVENT',null,'AUTHORISED',
              'revoked out of band with scripts/grant-administration.mjs', $2::jsonb)`,
      [by.trim(), JSON.stringify({ memberRef: member, role: ROLE })]);
    console.log(`Revoked ${ROLE} from ${member}. They lose access on their next request.`);
    process.exit(0);
  }

  const { rows } = await client.query(`
    insert into ticketing.administration_grants (member_ref, role, granted_by)
    values ($1,$2,$3)
    on conflict do nothing
    returning id, granted_at`, [member, ROLE, by.trim()]);
  if (rows.length === 0) {
    console.log(`${member} already holds an active ${ROLE} grant. Nothing changed.`);
    process.exit(0);
  }
  await client.query(`
    insert into ticketing.audit_events
      (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, safe_payload)
    values ('SYSTEM',$1,'administration.grant','EVENT',null,'AUTHORISED',
            'granted out of band with scripts/grant-administration.mjs', $2::jsonb)`,
    [by.trim(), JSON.stringify({ memberRef: member, role: ROLE })]);
  console.log(`Granted ${ROLE} to ${member}. It takes effect on their next request.`);
} finally {
  await client.end();
}
