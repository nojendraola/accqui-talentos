#!/usr/bin/env bash
# Phase A — Events launch-blocker release (#105, candidate 2463770) to STAGING ONLY.
#
# Project accqui-rewards-staging. Touches only the Events pieces:
#   events_stg database (migrations 017, 018), accqui-events-api-stg,
#   accqui-events-worker-stg, accqui-web-events-stg, and a new one-off job
#   accqui-events-migrate-stg that mirrors production's accqui-events-migrate-prd.
# Nothing in production. No settings changed on any service: image only.
# Stops at the first failure. Prints the previous images first, for rollback.
#
# Run it yourself:   bash deploy/staging/events/phase-a-staging.sh
set -euo pipefail

P=accqui-rewards-staging
R=europe-west2
REPO=europe-west2-docker.pkg.dev/$P/accqui-rewards
EVENTS_IMG=$REPO/events-ticketing@sha256:f7474b8b6ab641473fa2b46edc2dcd25a2a3f460c06ad0b195ef1d01f715256e
WEB_TAG=$REPO/accqui-web-events:2463770
SQL=$P:$R:accqui-rewards-staging

step() { printf '\n── %s ──\n' "$1"; }
fail() { printf '\nSTOPPED: %s\nNothing after this point was changed.\n' "$1" >&2; exit 1; }

step "0. Checks before changing anything"
ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
[ -n "$ACCOUNT" ] && [ "$ACCOUNT" != "(unset)" ] || fail "no gcloud account signed in (gcloud auth login)"
echo "Signed in as $ACCOUNT"
WEB_DIGEST="$(gcloud artifacts docker images describe "$WEB_TAG" --format='value(image_summary.digest)' 2>/dev/null || true)"
[ -n "$WEB_DIGEST" ] || fail "the website image $WEB_TAG is not built yet — wait for Claude to confirm the build"
WEB_IMG=$REPO/accqui-web-events@$WEB_DIGEST
echo "Events image:  $EVENTS_IMG"
echo "Website image: $WEB_IMG"
echo "Previous images (for rollback):"
echo "  api    $(gcloud run services describe accqui-events-api-stg --project $P --region $R --format='value(spec.template.spec.containers[0].image)')"
echo "         revision $(gcloud run services describe accqui-events-api-stg --project $P --region $R --format='value(status.latestReadyRevisionName)')"
echo "  worker $(gcloud run jobs describe accqui-events-worker-stg --project $P --region $R --format='value(spec.template.spec.template.spec.containers[0].image)')"
echo "  web    $(gcloud run services describe accqui-web-events-stg --project $P --region $R --format='value(spec.template.spec.containers[0].image)')"
echo "         revision $(gcloud run services describe accqui-web-events-stg --project $P --region $R --format='value(status.latestReadyRevisionName)')"

step "1. Migrations 017–018 on events_stg"
# Same user, secret and identity that applied staging's earlier Events migrations.
JOB_ARGS=(--project $P --region $R --image "$EVENTS_IMG" --command node --args src/migrate.js
  --service-account accqui-rw-migrate-staging@$P.iam.gserviceaccount.com
  --set-cloudsql-instances "$SQL"
  --set-env-vars "DATABASE_URL=postgresql://postgres@/events_stg?host=/cloudsql/$SQL"
  --set-secrets PGPASSWORD=accqui-rewards-migration-db-staging:2
  --tasks 1 --max-retries 0 --task-timeout 300s)
if gcloud run jobs describe accqui-events-migrate-stg --project $P --region $R >/dev/null 2>&1; then
  gcloud run jobs update accqui-events-migrate-stg "${JOB_ARGS[@]}"
else
  gcloud run jobs create accqui-events-migrate-stg "${JOB_ARGS[@]}"
fi
gcloud run jobs execute accqui-events-migrate-stg --project $P --region $R --wait || fail "the migrate job failed (see its logs)"
EXEC="$(gcloud run jobs executions list --job accqui-events-migrate-stg --project $P --region $R --limit 1 --format='value(metadata.name)')"
# The runner prints JSON, which Cloud Run stores as jsonPayload (not textPayload).
for attempt in 1 2 3 4 5 6; do sleep 10
RESULT="$(gcloud logging read "resource.type=cloud_run_job AND labels.\"run.googleapis.com/execution_name\"=\"$EXEC\" AND jsonPayload.skipped>=0" \
  --project $P --freshness=1h --limit 1 --format=json | python3 -c '
import json,sys
rows=json.load(sys.stdin)
p=rows[0]["jsonPayload"] if rows else {}
print("applied=" + ",".join(p.get("applied",[])) + " skipped=" + str(p.get("skipped","?")))')"
case "$RESULT" in *"skipped=?"*) continue ;; *) break ;; esac
done
echo "Migration result: $RESULT"
case "$RESULT" in
  *017_ticket_entry_revocations*018_attention_acknowledgements*) echo "017 and 018 applied." ;;
  "applied= skipped=18") echo "All 18 migrations were already present." ;;
  *) fail "017 and 018 are not both confirmed" ;;
esac

step "2. Events API (image only)"
gcloud run services update accqui-events-api-stg --project $P --region $R --image "$EVENTS_IMG"

step "3. Events worker job (image only)"
gcloud run jobs update accqui-events-worker-stg --project $P --region $R --image "$EVENTS_IMG"

step "4. Staging Events website (image only)"
gcloud run services update accqui-web-events-stg --project $P --region $R --image "$WEB_IMG"

step "Done"
echo "api    $(gcloud run services describe accqui-events-api-stg --project $P --region $R --format='value(status.latestReadyRevisionName)')"
echo "web    $(gcloud run services describe accqui-web-events-stg --project $P --region $R --format='value(status.latestReadyRevisionName)')"
echo "Tell Claude it finished; it verifies read-only and then walks you through S1–S4."
