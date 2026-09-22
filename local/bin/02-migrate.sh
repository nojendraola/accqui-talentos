#!/usr/bin/env bash
# Apply BOTH migration chains, each with its own repository's COMPLETE runner.
#
# Both chains, in full, from the first file. Never a hand-picked subset: a
# subset reproduces a schema that existed at some point in history and not the
# one the code expects, and that has already cost this project one withdrawn
# claim about how points balances behave.
#
#   Events  services/events-ticketing/db/*.sql   via src/migrate.js
#   Rewards backend/db/migrations/*.sql          via scripts/db/migrate.mjs,
#           then backend/db/grants.sql           via scripts/db/apply-grants.mjs
#
# The Rewards grants are SEPARATE and run AFTER, because they create the
# least-privilege runtime roles the migrations reference. Run them the other way
# round and the migration fails on a role that does not exist yet.
#
# Usage:  local/bin/02-migrate.sh [--events-only]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PGPORT_LOCAL="${ACCQUI_PGPORT:-55433}"
EVENTS_DB="postgresql://$(whoami)@127.0.0.1:$PGPORT_LOCAL/events_ticketing_dev"
REWARDS_DB="postgresql://$(whoami)@127.0.0.1:$PGPORT_LOCAL/accqui_rewards_dev"

echo "── Events booking service ─────────────────────────────────────────────"
( cd "$HERE/services/events-ticketing" && [ -d node_modules ] || npm ci )
DATABASE_URL="$EVENTS_DB" node "$HERE/services/events-ticketing/src/migrate.js"

if [ "${1:-}" = "--events-only" ]; then
  echo; echo "Events schema is ready. Skipping Rewards (--events-only)."
  exit 0
fi

MOBILE="${ACCQUI_MOBILE_DIR:-}"
if [ -z "$MOBILE" ] || [ ! -d "$MOBILE" ]; then
  cat >&2 <<'NOMOBILE'

Rewards migrations need the accqui-mobile checkout. Set ACCQUI_MOBILE_DIR to it:

    export ACCQUI_MOBILE_DIR=~/code/accqui-mobile-events-points
    local/bin/02-migrate.sh

Or run `local/bin/02-migrate.sh --events-only` and use the in-memory points
stand-in for now (option (a) in local/env/events.env.example).
NOMOBILE
  exit 1
fi

echo
echo "── Rewards points service ─────────────────────────────────────────────"
( cd "$MOBILE/backend" && [ -d node_modules ] || npm ci )
# The runner refuses any non-local host outright, which is why no acknowledgement
# flag appears anywhere in this script.
MIGRATION_DATABASE_URL="$REWARDS_DB" node "$MOBILE/scripts/db/migrate.mjs"
MIGRATION_DATABASE_URL="$REWARDS_DB" node "$MOBILE/scripts/db/apply-grants.mjs"

echo
echo "Both schemas are ready. Next: local/bin/03-seed.sh"
