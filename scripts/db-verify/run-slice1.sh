#!/usr/bin/env bash
# Disposable local proof that the Vertical-Slice-1 migrations apply cleanly and
# their RPCs behave + are ACL-locked, so they are SAFE to apply to a staging
# project:
#   0038 user_consents · 0039 add_property_rooms_idempotent ·
#   0040 record_consents_idempotent / current_consents / account_setup_state ·
#   0041 accepted_photo_counts.
#
# 0038 + 0040 reuse the existing scripts/verify-0040.sh (chain + consent
# idempotency + setup-state + ACL revocation) and scripts/verify-0040-concurrent.sh
# (idempotency under real parallel connections). 0039 and 0041 add the RUNTIME
# proofs those harnesses skip (0039's RPC is applied-but-never-called there; 0041
# has no disposable harness). Everything runs in throwaway Docker Postgres
# containers, removed on exit. NEVER connects to any remote/live database.
set -uo pipefail
cd "$(dirname "$0")/../.."
IMG="postgres:16-alpine"
FAILED=0
log() { printf '\n\033[1m%s\033[0m\n' "$*"; }

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required (this proof runs throwaway Postgres containers) — not found." >&2
  exit 2
fi

# Apply one real migration on a fresh container, then run its runtime harness.
# The harness \i's /work/<short>.sql, so the migration is copied under that name.
run_disposable() {   # short(e.g. 0039)  migration-file  harness-sql
  local short="$1" mig="$2" harness="$3" ctr="accqui-slice1-$1"
  docker rm -f "$ctr" >/dev/null 2>&1 || true
  docker run -d --name "$ctr" -e POSTGRES_PASSWORD=x -e POSTGRES_DB=test "$IMG" >/dev/null
  for _ in $(seq 1 30); do docker exec "$ctr" pg_isready -U postgres -d test >/dev/null 2>&1 && break; sleep 1; done
  docker exec "$ctr" mkdir -p /work
  docker cp "$mig" "$ctr":/work/"$short".sql
  docker cp "$harness" "$ctr":/work/harness.sql
  if docker exec -u postgres "$ctr" psql -v ON_ERROR_STOP=1 -d test -f /work/harness.sql 2>&1 | sed 's/^/    /'; then
    echo "  ✓ $short runtime proof"
  else
    echo "  ✗ $short runtime proof FAILED"; FAILED=1
  fi
  docker rm -f "$ctr" >/dev/null 2>&1 || true
}

log "0038 + 0039 + 0040 apply + compose; 0040 consent idempotency + account_setup_state + ACL (existing harness)…"
if bash scripts/verify-0040.sh >/tmp/slice1-0040.log 2>&1; then
  echo "  ✓ verify-0040 (chain + consent idempotency + setup-state + ACL revocation)"
else
  echo "  ✗ verify-0040 FAILED — see /tmp/slice1-0040.log"; FAILED=1
fi

log "0040 consent idempotency under REAL concurrency (existing harness)…"
if bash scripts/verify-0040-concurrent.sh >/tmp/slice1-0040c.log 2>&1; then
  echo "  ✓ verify-0040-concurrent"
else
  echo "  ✗ verify-0040-concurrent FAILED — see /tmp/slice1-0040c.log"; FAILED=1
fi

log "0039 add_property_rooms_idempotent RUNTIME (CREATED → REPLAYED → KEY_CONFLICT; PRIVATE self-assignment)…"
run_disposable 0039 supabase/migrations/0039_property_rooms_idempotency.sql scripts/db-verify/slice1-0039-rooms.sql

log "0041 accepted_photo_counts RUNTIME (SHARED household; PRIVATE subject-scope; PENDING/VIDEO excluded)…"
run_disposable 0041 supabase/migrations/0041_accepted_photo_counts_fn.sql scripts/db-verify/slice1-0041-counts.sql

log "RESULT:"
if [[ "$FAILED" == "0" ]]; then
  echo "  ✅ ALL SLICE-1 MIGRATION PROOFS PASSED — 0038→0041 apply cleanly + behave + are ACL-locked (safe to apply to staging)."
else
  echo "  ❌ SOME SLICE-1 MIGRATION PROOFS FAILED (see above)."
fi
exit $FAILED
