#!/usr/bin/env bash
# Ephemeral local verification for migration 0040 — NEVER touches live.
set -euo pipefail
C=accqui-pg-0040
docker rm -f "$C" >/dev/null 2>&1 || true
docker run -d --name "$C" -e POSTGRES_PASSWORD=x -e POSTGRES_DB=test postgres:16-alpine >/dev/null
# wait until ready
for i in $(seq 1 30); do docker exec "$C" pg_isready -U postgres -d test >/dev/null 2>&1 && break; sleep 1; done
docker exec "$C" mkdir -p /work
docker cp supabase/migrations/0038_user_consents.sql "$C":/work/0038.sql
docker cp supabase/migrations/0039_property_rooms_idempotency.sql "$C":/work/0039.sql
docker cp supabase/migrations/0040_consent_idempotency_ledger.sql "$C":/work/0040.sql
docker cp scripts/verify-0040-consent.sql "$C":/work/harness.sql
set +e
docker exec -u postgres "$C" psql -v ON_ERROR_STOP=1 -d test -f /work/harness.sql 2>&1
rc=$?
set -e
docker rm -f "$C" >/dev/null 2>&1 || true
exit $rc
