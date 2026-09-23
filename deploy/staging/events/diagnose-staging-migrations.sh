#!/usr/bin/env bash
# READ-ONLY. Which Events migrations does the staging database (events_stg) really have?
#
# Runs ONE execution of the accqui-events-migrate-stg job with its command
# overridden to a read-only query (no INSERT/UPDATE/DDL; the transaction is
# READ ONLY, so the database itself refuses any write). The job's settings are
# not changed. Prints the answer from the logs.
#
# Run it yourself:  bash deploy/staging/events/diagnose-staging-migrations.sh
set -euo pipefail
P=accqui-rewards-staging; R=europe-west2

read -r -d '' CODE <<'JS' || true
const pg = require("pg");
(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("begin transaction read only");
  const one = async (sql) => (await c.query(sql)).rows;
  const has = async (sql) => (await c.query(sql)).rowCount > 0;
  const out = {};
  out.who = (await one("select current_user as u, current_database() as d"))[0];
  out.trackingTable = await has("select 1 from information_schema.tables where table_schema='public' and table_name='ticketing_migrations'");
  out.tracked = out.trackingTable ? (await one("select name from public.ticketing_migrations order by name")).map((r) => r.name) : [];
  out.otherTrackingTables = (await one("select table_schema||'.'||table_name as t from information_schema.tables where table_name ilike '%migration%'")).map((r) => r.t);
  out.ticketingTables = (await one("select count(*)::int as n from information_schema.tables where table_schema='ticketing' and table_type='BASE TABLE'"))[0].n;
  const col = (t, cname) => has(`select 1 from information_schema.columns where table_schema='ticketing' and table_name='${t}' and column_name='${cname}'`);
  const tab = (t) => has(`select 1 from information_schema.tables where table_schema='ticketing' and table_name='${t}'`);
  const con = (n) => has(`select 1 from pg_constraint where conname='${n}'`);
  out.markers = {
    "002 events.pricing_version": await col("events", "pricing_version"),
    "003 orders": await tab("orders"),
    "004 payment_intents": await tab("payment_intents"),
    "005 order_reservation_requests": await tab("order_reservation_requests"),
    "007 tickets": await tab("tickets"),
    "009 max_per_account REMOVED": !(await col("events", "max_per_account")),
    "010 scanner_devices": await tab("scanner_devices"),
    "011 scanner_devices.storage_loss_reported_at": await col("scanner_devices", "storage_loss_reported_at"),
    "012 orders.points_sync_generation": await col("orders", "points_sync_generation"),
    "013 administration_grants": await tab("administration_grants"),
    "014 order_delivery_contacts": await tab("order_delivery_contacts"),
    "015 delivery_unknown_has_reason": await con("delivery_unknown_has_reason"),
    "016 PRODUCTION trust domain allowed": (await one("select pg_get_constraintdef(oid) as d from pg_constraint where conname='signing_key_domain'"))[0]?.d?.includes("PRODUCTION") ?? false,
    "017 ticket_entry_revocations": await tab("ticket_entry_revocations"),
    "018 attention_acknowledgements": await tab("attention_acknowledgements"),
  };
  await c.query("rollback");
  await c.end();
  console.log("DIAGNOSIS " + JSON.stringify(out));
})().catch((e) => { console.error("DIAGNOSIS-ERROR " + e.message); process.exit(1); });
JS

echo "Running one read-only diagnostic execution…"
gcloud run jobs execute accqui-events-migrate-stg --project $P --region $R --wait \
  --args="^~^-e~$CODE" >/dev/null 2>&1 || echo "(the execution reported an error; the log below says why)"
EXEC="$(gcloud run jobs executions list --job accqui-events-migrate-stg --project $P --region $R --limit 1 --format='value(metadata.name)')"
sleep 10
gcloud logging read "resource.type=cloud_run_job AND labels.\"run.googleapis.com/execution_name\"=\"$EXEC\" AND textPayload:\"DIAGNOSIS\"" \
  --project $P --freshness=1h --limit 2 --format='value(textPayload)'
echo "Execution: $EXEC — tell Claude it finished."
