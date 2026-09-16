#!/usr/bin/env bash
# What is actually running, and what is each thing configured as?
#
# Written for the moment when something does not work and the question is which
# of four processes is wrong. Every line says what it checked.
set -uo pipefail

PGPORT_LOCAL="${ACCQUI_PGPORT:-55433}"
say() { printf '%-34s %s\n' "$1" "$2"; }
probe() { curl -fsS --max-time 2 "$1" >/dev/null 2>&1 && echo "UP" || echo "down"; }

echo "── Processes ──────────────────────────────────────────────────────────"
if command -v pg_isready >/dev/null 2>&1; then
  say "PostgreSQL :$PGPORT_LOCAL" "$(pg_isready -h 127.0.0.1 -p "$PGPORT_LOCAL" -q && echo UP || echo down)"
else
  say "PostgreSQL :$PGPORT_LOCAL" "pg_isready not on PATH"
fi
say "Rewards    :8200" "$(probe http://127.0.0.1:8200/health/ready)"
say "Events     :8100" "$(probe http://127.0.0.1:8100/health/ready)"
say "Website    :3000" "$(probe http://localhost:3000/app/events)"

echo
echo "── Data ───────────────────────────────────────────────────────────────"
# psql connects as your own user, which is the role that owns this cluster
# because you are the one who ran initdb. PGUSER overrides it if you need that.
PSQL_USER="${PGUSER:-$(whoami)}"
if command -v psql >/dev/null 2>&1; then
  q() { psql -h 127.0.0.1 -p "$PGPORT_LOCAL" -U "$PSQL_USER" -d events_ticketing_dev -qtAc "$1" 2>/dev/null; }
  say "published events" "$(q "select count(*) from ticketing.events where status='PUBLISHED'" || echo '?')"
  say "orders" "$(q "select coalesce(string_agg(status || ' x' || n, ', '), 'none') from (select status, count(*) n from ticketing.orders group by 1 order by 1) s" || echo '?')"
  say "seats held / committed" "$(q "select coalesce(sum(held),0) || ' / ' || coalesce(sum(committed),0) from ticketing.event_inventory" || echo '?')"
  say "test tickets issued" "$(q "select count(*) || ' tickets, ' || (select count(*) from ticketing.ticket_issuances) || ' orders' from ticketing.tickets" || echo 'none (migration 007 not applied?)')"
  say "ticket email deliveries" "$(q "select coalesce(string_agg(status || ' x' || n, ', '), 'none') from (select status, count(*) n from ticketing.ticket_deliveries group by 1) s" || echo '?')"
else
  echo "  psql not on PATH"
fi

echo
echo "── Queue ──────────────────────────────────────────────────────────────"
if command -v psql >/dev/null 2>&1; then
  psql -h 127.0.0.1 -p "$PGPORT_LOCAL" -U "$PSQL_USER" -d events_ticketing_dev -qtAc \
    "select status || ' ' || kind || ' x' || n from (select status, kind, count(*) n from ticketing.outbox group by 1,2) q order by 1" \
    2>/dev/null | sed 's/^/  /' || echo "  (could not read the outbox)"
  echo
  echo "  PENDING items need the worker running, or nothing will ever drain them."
  echo "  ABANDONED items are waiting for a PERSON. Nothing releases them on a"
  echo "  timer, and nothing should: a RECONCILE_POINTS_HOLD that gave up means"
  echo "  we could not establish what Rewards is holding, and returning the seat"
  echo "  on a guess is how somebody's points get stranded. Re-queue one with:"
  echo "    POST /v1/staff/payments/outbox/<id>/retry"
else
  echo "  psql not on PATH"
fi

echo
echo "── Is the browser actually running the app? ───────────────────────────"
echo "  Open http://localhost:3000/hydration-probe and press the button."
echo "  MOUNTED + a number that goes up = yes. Anything else = read that page."
