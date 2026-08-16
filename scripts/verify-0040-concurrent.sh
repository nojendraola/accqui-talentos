#!/usr/bin/env bash
# REAL concurrent verification for 0040 — independent parallel CONNECTIONS, not a
# sequential replay. Ephemeral local Postgres only; NEVER touches live.
#
# Proves, under genuine interleaving:
#   s1  same key + same request      -> one CREATED, one REPLAYED, ONE batch
#   s2  same key + different request -> one CREATED, one KEY_CONFLICT, loser writes nothing
#   s3  different keys + same state  -> both CREATED, NO flood (no duplicate events)
#   s4  ordering inversion           -> event_sequence (not decided_at) is "current"
# plus: no stranded ledger rows, and no deadlocks (any 40P01 fails the run).
set -euo pipefail
cd "$(dirname "$0")/.."

C=accqui-pg-0040c
OUT=$(mktemp -d)
trap 'docker rm -f "$C" >/dev/null 2>&1 || true; rm -rf "$OUT"' EXIT

docker rm -f "$C" >/dev/null 2>&1 || true
docker run -d --name "$C" -e POSTGRES_PASSWORD=x -e POSTGRES_DB=test postgres:16-alpine >/dev/null
for _ in $(seq 1 30); do docker exec "$C" pg_isready -U postgres -d test >/dev/null 2>&1 && break; sleep 1; done

docker exec "$C" mkdir -p /work
docker cp supabase/migrations/0038_user_consents.sql "$C":/work/0038.sql
docker cp supabase/migrations/0039_property_rooms_idempotency.sql "$C":/work/0039.sql
docker cp supabase/migrations/0040_consent_idempotency_ledger.sql "$C":/work/0040.sql
for f in verify-0040-concurrent.sql conc-session.sql conc-s4-a.sql conc-s4-b.sql conc-assert.sql; do
  docker cp "scripts/$f" "$C":/work/"$f"
done

docker exec -u postgres "$C" psql -v ON_ERROR_STOP=1 -d test -f /work/verify-0040-concurrent.sql

HA=$(printf 'a%.0s' $(seq 1 64))
HB=$(printf 'b%.0s' $(seq 1 64))
# Full account-creation batches (both required docs + a PRODUCT_UPDATES answer).
# The two differ only in the PRODUCT_UPDATES decision, so their request hashes
# differ — that is what makes s2's same-key clash a KEY_CONFLICT. PRODUCT_UPDATES
# carries no document version (coherence CHECK), granted or withdrawn.
BODY_WD='[{"type":"TERMS_OF_USE","decision":"GRANTED","document_version":"2026-08-16"},{"type":"PRIVACY_NOTICE","decision":"GRANTED","document_version":"2026-08-16"},{"type":"PRODUCT_UPDATES","decision":"WITHDRAWN","document_version":null}]'
BODY_GR='[{"type":"TERMS_OF_USE","decision":"GRANTED","document_version":"2026-08-16"},{"type":"PRIVACY_NOTICE","decision":"GRANTED","document_version":"2026-08-16"},{"type":"PRODUCT_UPDATES","decision":"GRANTED","document_version":null}]'
# Settings-only PRODUCT_UPDATES toggles for the s4 inversion (S4 already consented).
BODY_PU_G='[{"type":"PRODUCT_UPDATES","decision":"GRANTED","document_version":null}]'
BODY_PU_W='[{"type":"PRODUCT_UPDATES","decision":"WITHDRAWN","document_version":null}]'

fail=0
psql() { docker exec -u postgres "$C" psql -v ON_ERROR_STOP=1 -d test "$@"; }

# Launch one session in the background of THIS shell (not a $() subshell, or the
# job would not be waitable), logging to $OUT/<tag>.log. PID lands in $LASTPID.
LASTPID=""
sess() { local tag=$1; shift; psql "$@" >"$OUT/$tag.log" 2>&1 & LASTPID=$!; }

# Wait on a pair of PIDs; on nonzero exit or a deadlock, dump logs and mark fail.
join_pair() {
  local scen=$1 pa=$2 pb=$3 ra=0 rb=0
  wait "$pa" || ra=$?
  wait "$pb" || rb=$?
  if [ "$ra" != 0 ] || [ "$rb" != 0 ]; then
    echo "!! $scen session failure (rc a=$ra b=$rb)"; cat "$OUT/$scen"-*.log; fail=1
  fi
  if grep -qi "deadlock detected" "$OUT/$scen"-*.log; then
    echo "!! $scen DEADLOCK (SQLSTATE 40P01)"; fail=1
  fi
}

S1=51111111-1111-1111-1111-111111111111
S2=52222222-2222-2222-2222-222222222222
S3=53333333-3333-3333-3333-333333333333
S4=54444444-4444-4444-4444-444444444444

echo "== s1: same key + same request =="
sess s1-a -f /work/conc-session.sql -v usr="$S1" -v key=key-s1-same -v hash="$HA" -v body="$BODY_WD" -v scen=s1 -v sess=a -v mygate=s1-a -v othergate=s1-b -v hold=0.3; pa=$LASTPID
sess s1-b -f /work/conc-session.sql -v usr="$S1" -v key=key-s1-same -v hash="$HA" -v body="$BODY_WD" -v scen=s1 -v sess=b -v mygate=s1-b -v othergate=s1-a -v hold=0.3; pb=$LASTPID
join_pair s1 "$pa" "$pb"

echo "== s2: same key + different request =="
sess s2-a -f /work/conc-session.sql -v usr="$S2" -v key=key-s2-clash -v hash="$HA" -v body="$BODY_WD" -v scen=s2 -v sess=a -v mygate=s2-a -v othergate=s2-b -v hold=0.3; pa=$LASTPID
sess s2-b -f /work/conc-session.sql -v usr="$S2" -v key=key-s2-clash -v hash="$HB" -v body="$BODY_GR" -v scen=s2 -v sess=b -v mygate=s2-b -v othergate=s2-a -v hold=0.3; pb=$LASTPID
join_pair s2 "$pa" "$pb"

echo "== s3: different keys + identical state =="
sess s3-a -f /work/conc-session.sql -v usr="$S3" -v key=key-s3-aaa -v hash="$HA" -v body="$BODY_WD" -v scen=s3 -v sess=a -v mygate=s3-a -v othergate=s3-b -v hold=0.3; pa=$LASTPID
sess s3-b -f /work/conc-session.sql -v usr="$S3" -v key=key-s3-bbb -v hash="$HB" -v body="$BODY_WD" -v scen=s3 -v sess=b -v mygate=s3-b -v othergate=s3-a -v hold=0.3; pb=$LASTPID
join_pair s3 "$pa" "$pb"

echo "== s4: ordering inversion (transaction-start order inverted vs applied order) =="
sess s4-a -f /work/conc-s4-a.sql -v usr="$S4" -v body_g="$BODY_PU_G"; pa=$LASTPID
sess s4-b -f /work/conc-s4-b.sql -v usr="$S4" -v body_w="$BODY_PU_W"; pb=$LASTPID
join_pair s4 "$pa" "$pb"

echo "== assertions (as owner) =="
if ! psql -f /work/conc-assert.sql; then fail=1; fi

exit $fail
