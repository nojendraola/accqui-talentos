#!/usr/bin/env bash
# Create and start a DISPOSABLE PostgreSQL cluster for local Events work.
#
# Disposable is the point. It lives in its own directory, on its own port, and
# `99-stop.sh --destroy` removes it completely. It does not touch, upgrade,
# read or interfere with any PostgreSQL you already run: a Homebrew service on
# 5432, Postgres.app, a Docker container — all untouched, because nothing here
# uses port 5432 or the default data directory.
#
# Usage:  local/bin/01-postgres-up.sh
set -euo pipefail

ACCQUI_LOCAL_DIR="${ACCQUI_LOCAL_DIR:-$HOME/.accqui-local}"
PGPORT_LOCAL="${ACCQUI_PGPORT:-55433}"
DATA_DIR="$ACCQUI_LOCAL_DIR/pgdata"
LOG_FILE="$ACCQUI_LOCAL_DIR/postgres.log"

# Find the tools. Homebrew keeps versioned PostgreSQL off the default PATH, so
# looking there explicitly saves a confusing "command not found".
#
# The versioned 16/17 installs are checked BEFORE whatever is first on PATH.
# Measured on a Mac with Homebrew postgresql@14 linked: PATH-first picked 14,
# the Events chain applied, and the Rewards chain then failed at migration 012
# (`NULLS NOT DISTINCT` is PostgreSQL 15+). A cluster is created once, so the
# wrong major version is expensive to discover late.
find_bin() {
  for prefix in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
                /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin \
                /Applications/Postgres.app/Contents/Versions/latest/bin; do
    [ -x "$prefix/$1" ] && { echo "$prefix/$1"; return; }
  done
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"; return; fi
  echo ""
}

# Homebrew's PostgreSQL 16 on macOS refuses to start with "postmaster became
# multithreaded during startup" when no locale is set (observed 16 Sep 2026).
# Setting one for this process only fixes it and changes nothing else.
if [ "$(uname -s)" = "Darwin" ] && [ -z "${LC_ALL:-}" ]; then
  export LC_ALL=en_US.UTF-8
fi

INITDB="$(find_bin initdb)"; PG_CTL="$(find_bin pg_ctl)"; CREATEDB="$(find_bin createdb)"
if [ -z "$INITDB" ] || [ -z "$PG_CTL" ] || [ -z "$CREATEDB" ]; then
  cat >&2 <<'MISSING'
PostgreSQL command-line tools were not found.

On a Mac with Homebrew:

    brew install postgresql@16

You do NOT need to `brew services start` it — this script runs its own cluster
on its own port and leaves any service you already have alone.
MISSING
  exit 1
fi

echo "Using: $("$INITDB" --version)"
PG_MAJOR="$("$INITDB" --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')"
if [ "${PG_MAJOR:-0}" -lt 15 ]; then
  cat >&2 <<OLDPG
PostgreSQL $PG_MAJOR is too old for the Rewards migrations (they need 15 or newer;
16 or 17 is what this setup is tested with). Install one alongside it:

    brew install postgresql@16

Your existing PostgreSQL is left alone; this script finds the versioned install.
OLDPG
  exit 1
fi
mkdir -p "$ACCQUI_LOCAL_DIR"

if [ ! -f "$DATA_DIR/PG_VERSION" ]; then
  echo "Creating a new cluster in $DATA_DIR"
  # Trust auth on loopback only. This cluster holds invented test data, is
  # reachable from this machine alone, and a password would be one more thing
  # to put in a file. It is NOT a pattern for anything deployed.
  "$INITDB" -D "$DATA_DIR" --auth-local=trust --auth-host=trust --encoding=UTF8 >/dev/null
else
  echo "Reusing the cluster already in $DATA_DIR"
fi

if "$PG_CTL" -D "$DATA_DIR" status >/dev/null 2>&1; then
  echo "Already running."
else
  # -h 127.0.0.1 binds loopback ONLY: nothing on your network can reach it.
  #
  # -k '' turns OFF unix-domain sockets. Everything here connects over TCP to
  # 127.0.0.1, so the socket is unused, and switching it off removes three ways
  # this can fail that have nothing to do with your work: a system socket
  # directory that is not writable, the 107-byte limit on a socket path (easy to
  # exceed if this directory is nested), and a socket sitting where it could be
  # confused with the one belonging to a PostgreSQL you already run.
  #
  # The cost is that `psql` with no -h will not find this cluster. Always pass
  # the host and port, as every command in these scripts and in the handoff
  # document does:
  #     psql -h 127.0.0.1 -p PORT -d events_ticketing_dev
  "$PG_CTL" -D "$DATA_DIR" -l "$LOG_FILE" \
    -o "-p $PGPORT_LOCAL -h 127.0.0.1 -k ''" -w start
fi

for db in events_ticketing_dev accqui_rewards_dev; do
  if "$CREATEDB" -h 127.0.0.1 -p "$PGPORT_LOCAL" "$db" 2>/dev/null; then
    echo "Created database $db"
  else
    echo "Database $db already exists"
  fi
done

cat <<SUMMARY

PostgreSQL is up on port $PGPORT_LOCAL.

  Events   DATABASE_URL=postgresql://$(whoami)@127.0.0.1:$PGPORT_LOCAL/events_ticketing_dev
  Rewards  DATABASE_URL=postgresql://$(whoami)@127.0.0.1:$PGPORT_LOCAL/accqui_rewards_dev

Put those in local/env/events.env and local/env/rewards.env.
Log file: $LOG_FILE

Next: local/bin/02-migrate.sh
SUMMARY
