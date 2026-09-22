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
  for prefix in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
                /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin \
                /Applications/Postgres.app/Contents/Versions/latest/bin; do
    [ -x "$prefix/$1" ] && { echo "$prefix/$1"; return; }
  done
  echo ""
}

# ── Finding the processes ───────────────────────────────────────────────────
# An earlier version matched on paths like "events-ticketing/src/index.js" and
# quietly stopped nothing, because the documented way to start these is
# `cd services/events-ticketing && npm start` — which leaves a command line of
# exactly `node src/index.js`, with no project name in it anywhere.
#
# So the ones with a port are found BY PORT, and killed only if the process
# holding it looks like ours; the worker, which has no port, is matched on its
# script path. Every kill prints what it stopped, so nothing happens that you
# cannot check.
EVENTS_PORT="${ACCQUI_EVENTS_PORT:-8100}"
REWARDS_PORT="${ACCQUI_REWARDS_PORT:-8200}"
WEB_PORT="${ACCQUI_WEB_PORT:-3000}"

# Recognisably one of ours: a NODE process running one of our entry points.
#
# Both halves matter. Without the first, a shell that merely mentions the path
# matches — the terminal you typed the command into, whose command line still
# contains it. Killing that is not what anybody asked for, so the check looks at
# the program being run, not just at the text of the line.
ours() {
  program="${1%% *}"                 # argv[0]
  case "$(basename "$program")" in
    node|node22|npm|npx|next|next-server) ;;
    *) return 1 ;;
  esac
  case "$1" in
    *src/index.js*|*src/worker.js*|*events-points-dev-server*|*next*dev*|*next-server*) return 0 ;;
    *) return 1 ;;
  esac
}

# ...and started from THIS checkout (or the accqui-mobile checkout). A command
# line like `next dev` or `node src/index.js` is shared by every project on the
# machine, so a Next dev server from an unrelated repository holding port 3000
# would otherwise be stopped. The process's working directory is the evidence.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
MOBILE_DIR="$( [ -n "${ACCQUI_MOBILE_DIR:-}" ] && cd "$ACCQUI_MOBILE_DIR" 2>/dev/null && pwd -P || true)"
started_here() {
  command -v lsof >/dev/null 2>&1 || return 1
  cwd="$(lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1)"
  case "$cwd" in
    "$HERE"|"$HERE"/*) return 0 ;;
  esac
  if [ -n "$MOBILE_DIR" ]; then
    case "$cwd" in "$MOBILE_DIR"|"$MOBILE_DIR"/*) return 0 ;; esac
  fi
  return 1
}

stop_pid() {
  cmd="$(ps -o command= -p "$1" 2>/dev/null)"
  [ -z "$cmd" ] && return 0
  if ours "$cmd" && ! started_here "$1"; then
    echo "Left alone, started from another directory: $(echo "$cmd" | cut -c1-40)  (pid $1)"
    return 0
  fi
  if ours "$cmd"; then
    kill "$1" 2>/dev/null && echo "Stopped: $(echo "$cmd" | cut -c1-60)  (pid $1)"
  else
    echo "Left alone on that port, not ours: $(echo "$cmd" | cut -c1-48)  (pid $1)"
  fi
}

if command -v lsof >/dev/null 2>&1; then
  for port in "$EVENTS_PORT" "$REWARDS_PORT" "$WEB_PORT"; do
    for pid in $(lsof -ti "tcp:$port" 2>/dev/null); do stop_pid "$pid"; done
  done
else
  echo "note: lsof not found, falling back to matching command lines only"
  for pattern in "src/index.js" "events-points-dev-server" "next/dist/bin/next dev"; do
    for pid in $(pgrep -f "$pattern" 2>/dev/null); do stop_pid "$pid"; done
  done
fi

# The worker has no port to find it by.
for pid in $(pgrep -f "src/worker.js" 2>/dev/null); do stop_pid "$pid"; done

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
