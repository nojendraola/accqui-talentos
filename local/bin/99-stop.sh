#!/usr/bin/env bash
# Stop everything. With --destroy, also delete the disposable cluster.
#
# Two levels on purpose:
#
#   (no flag)    stop the four processes, KEEP the databases. Tomorrow you pick
#                up where you left off.
#   --destroy    also delete the cluster directory. Everything in it is gone:
#                events, orders, payments, the local Rewards ledger. There is no
#                undo and there is not meant to be — it is invented test data,
#                and a local database you are afraid to delete has stopped being
#                a test database.
#
# It only ever touches things this setup created. Your own PostgreSQL, on its
# own port and data directory, is not affected by either level.
set -uo pipefail

ACCQUI_LOCAL_DIR="${ACCQUI_LOCAL_DIR:-$HOME/.accqui-local}"
DATA_DIR="$ACCQUI_LOCAL_DIR/pgdata"

find_bin() {
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"; return; fi
  for prefix in /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin \
                /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
                /Applications/Postgres.app/Contents/Versions/latest/bin; do
    [ -x "$prefix/$1" ] && { echo "$prefix/$1"; return; }
  done
  echo ""
}

# Each process is matched by the exact script path it runs, so this cannot stop
# an unrelated `node` or somebody else's `next dev`.
for pattern in "events-ticketing/src/index.js" \
               "events-ticketing/src/worker.js" \
               "events-points-dev-server.ts" \
               "next/dist/bin/next dev"; do
  if pgrep -f "$pattern" >/dev/null 2>&1; then
    pkill -f "$pattern" && echo "Stopped: $pattern"
  fi
done

PG_CTL="$(find_bin pg_ctl)"
if [ -n "$PG_CTL" ] && [ -d "$DATA_DIR" ] && "$PG_CTL" -D "$DATA_DIR" status >/dev/null 2>&1; then
  "$PG_CTL" -D "$DATA_DIR" -m fast -w stop >/dev/null && echo "Stopped: PostgreSQL"
fi

if [ "${1:-}" = "--destroy" ]; then
  # Refuse to delete anything that is not obviously ours.
  if [ -f "$DATA_DIR/PG_VERSION" ]; then
    rm -rf "$ACCQUI_LOCAL_DIR"
    echo "Deleted: $ACCQUI_LOCAL_DIR (cluster and all local Events/Rewards data)"
  else
    echo "Nothing to destroy: $DATA_DIR is not a PostgreSQL data directory."
  fi
else
  echo
  echo "Databases kept in $DATA_DIR. Start again with local/bin/01-postgres-up.sh,"
  echo "or delete everything with: local/bin/99-stop.sh --destroy"
fi

echo
echo "Not touched by this script, and worth knowing:"
echo "  * your own PostgreSQL, on its own port and data directory"
echo "  * the git worktrees — remove one with 'git worktree remove <path>'"
echo "  * 'stripe listen', if you started it; stop it with Ctrl-C in its window"
