#!/usr/bin/env bash
# LOCAL login roles for the Events booking service and worker, so they run with
# the least-privilege roles the migrations grant — never as the cluster owner.
#
#   ticketing_api_local     LOGIN, member of ticketing_api     -> booking service
#   ticketing_worker_local  LOGIN, member of ticketing_worker  -> recovery worker
#
# NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS, and they own nothing: every
# privilege they have comes from the GRANTs in services/events-ticketing/db.
# No password — this disposable cluster trusts loopback only (01-postgres-up.sh).
# A deployment attaches its own credentials (Cloud SQL IAM) to the NOLOGIN roles;
# nothing here is a pattern for that.
#
# Migrations still run as the cluster owner (02-migrate.sh). That is the
# migrator's role, not the service's.
#
# Usage:  local/bin/06-runtime-roles.sh
set -euo pipefail
PGPORT_LOCAL="${ACCQUI_PGPORT:-55433}"
PSQL="$(command -v /opt/homebrew/opt/postgresql@16/bin/psql || command -v psql)"

"$PSQL" -h 127.0.0.1 -p "$PGPORT_LOCAL" -d events_ticketing_dev -v ON_ERROR_STOP=1 -q <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ticketing_api_local') then
    create role ticketing_api_local login nosuperuser nocreatedb nocreaterole nobypassrls in role ticketing_api;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'ticketing_worker_local') then
    create role ticketing_worker_local login nosuperuser nocreatedb nocreaterole nobypassrls in role ticketing_worker;
  end if;
end
$$;
SQL

U="ticketing_api_local"; V="ticketing_worker_local"
cat <<SUMMARY
Login roles ready (no password; loopback trust on this disposable cluster).

In local/env/events.env (booking service):
  DATABASE_URL=postgresql://$U@127.0.0.1:$PGPORT_LOCAL/events_ticketing_dev

In local/env/worker.env (sourced AFTER events.env, so it overrides):
  DATABASE_URL=postgresql://$V@127.0.0.1:$PGPORT_LOCAL/events_ticketing_dev

Keep running migrations as yourself: local/bin/02-migrate.sh.
SUMMARY
