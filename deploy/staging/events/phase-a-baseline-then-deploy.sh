#!/usr/bin/env bash
# Phase A, second attempt. STAGING ONLY (accqui-rewards-staging).
#
# Why: staging's Events database (events_stg) has migrations 001–015 (confirmed
# by the read-only diagnosis, execution accqui-events-migrate-stg-4t4nb), but
# they were applied without being recorded in public.ticketing_migrations, so
# the runner started again at 001 and stopped (safely, nothing changed).
#
# Step 1 records 001–015 as applied. It writes ONLY those 15 names into the
# tracking table — no Events data, no schema. It re-checks inside the same
# transaction and refuses unless: the tracking table is still empty, every
# marker of 002–015 is present, and 016 is absent. Otherwise it changes nothing.
# Step 2 runs the unchanged Phase A script: migrations 016–018, then the API,
# worker and website images.
#
# Run it yourself:  bash deploy/staging/events/phase-a-baseline-then-deploy.sh
set -euo pipefail
P=accqui-rewards-staging; R=europe-west2
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

read -r -d '' CODE <<'JS' || true
const pg = require("pg");
(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("begin");
  const has = async (sql) => (await c.query(sql)).rowCount > 0;
  const col = (t, n) => has(`select 1 from information_schema.columns where table_schema='ticketing' and table_name='${t}' and column_name='${n}'`);
  const tab = (t) => has(`select 1 from information_schema.tables where table_schema='ticketing' and table_name='${t}'`);
  await c.query("lock table public.ticketing_migrations in exclusive mode");
  const tracked = (await c.query("select count(*)::int as n from public.ticketing_migrations")).rows[0].n;
  const p016 = ((await c.query("select pg_get_constraintdef(oid) as d from pg_constraint where conname='signing_key_domain'")).rows[0]?.d ?? "").includes("PRODUCTION");
  const checks = {
    trackingEmpty: tracked === 0,
    m002: await col("events", "pricing_version"), m003: await tab("orders"), m004: await tab("payment_intents"),
    m005: await tab("order_reservation_requests"), m007: await tab("tickets"), m009: !(await col("events", "max_per_account")),
    m010: await tab("scanner_devices"), m011: await col("scanner_devices", "storage_loss_reported_at"),
    m012: await col("orders", "points_sync_generation"), m013: await tab("administration_grants"),
    m014: await tab("order_delivery_contacts"), m015: await has("select 1 from pg_constraint where conname='delivery_unknown_has_reason'"),
    m016absent: !p016, m017absent: !(await tab("ticket_entry_revocations")), m018absent: !(await tab("attention_acknowledgements")),
  };
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  if (failed.length) { await c.query("rollback"); await c.end(); console.log("BASELINE-REFUSED " + JSON.stringify(failed)); process.exit(1); }
  const names = ["001_events_foundation.sql","002_event_pricing_versions.sql","003_orders_reservations.sql","004_payments.sql",
    "005_reservation_sequence.sql","006_points_hold_reconciliation.sql","007_tickets.sql",
    "008_settlement_outside_transaction_and_worker_grants.sql","009_remove_purchase_limits.sql","010_offline_scanning.sql",
    "011_scanner_storage_loss.sql","012_points_hold_sync.sql","013_administration_grants.sql","014_delivery_contacts.sql",
    "015_delivery_unknown_outcomes.sql"];
  for (const n of names) await c.query("insert into public.ticketing_migrations (name) values ($1)", [n]);
  await c.query("commit");
  await c.end();
  console.log("BASELINE-RECORDED " + JSON.stringify(names.length));
})().catch((e) => { console.error("BASELINE-ERROR " + e.message); process.exit(1); });
JS

printf '\n── 1. Record 001–015 as applied (guarded) ──\n'
gcloud run jobs execute accqui-events-migrate-stg --project $P --region $R --wait \
  --args="^~^-e~$CODE" >/dev/null 2>&1 || true
EXEC="$(gcloud run jobs executions list --job accqui-events-migrate-stg --project $P --region $R --limit 1 --format='value(metadata.name)')"
sleep 10
RESULT="$(gcloud logging read "resource.type=cloud_run_job AND labels.\"run.googleapis.com/execution_name\"=\"$EXEC\" AND textPayload:\"BASELINE\"" \
  --project $P --freshness=1h --limit 2 --format='value(textPayload)')"
echo "$EXEC: $RESULT"
echo "$RESULT" | grep -q "BASELINE-RECORDED 15" || { echo "STOPPED: the baseline was not recorded. Nothing else was changed." >&2; exit 1; }

printf '\n── 2. Phase A (migrations 016–018, then images) ──\n'
bash "$HERE/phase-a-staging.sh"
