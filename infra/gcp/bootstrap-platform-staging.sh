#!/usr/bin/env bash

set -euo pipefail

# Idempotent shadow foundation for the Supabase exit rehearsal.
# This script deliberately creates no production data, imports no identities,
# changes no Firebase sign-in configuration and never touches the Rewards SQL
# instance. Run it only with a reviewed GCP identity. Set ACCQUI_GCP_OPERATOR to
# an explicit user: or serviceAccount: principal only when that operator needs
# tenant-scoped acceptance-test impersonation of the two staging identities.

gcp_project="${ACCQUI_GCP_PROJECT:-accqui-rewards-production}"
gcp_region="${ACCQUI_GCP_REGION:-europe-west2}"
gcp_network="${ACCQUI_GCP_NETWORK:-accqui-rewards-production}"

sql_instance="accqui-platform-staging"
sql_database="accqui_platform"
migration_sa_id="accqui-platform-migrate-stg"
runtime_sa_id="accqui-platform-runtime-stg"
migration_sa="${migration_sa_id}@${gcp_project}.iam.gserviceaccount.com"
runtime_sa="${runtime_sa_id}@${gcp_project}.iam.gserviceaccount.com"
operator_member="${ACCQUI_GCP_OPERATOR:-}"

recruitment_bucket="gs://accqui-platform-staging-recruitment-351995872901"
property_bucket="gs://accqui-platform-staging-property-351995872901"
community_bucket="gs://accqui-platform-staging-community-351995872901"

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    printf 'Required command is unavailable: %s\n' "$1" >&2
    exit 1
  }
}

ensure_service_account() {
  local account_id="$1"
  local display_name="$2"
  local email="${account_id}@${gcp_project}.iam.gserviceaccount.com"

  if gcloud iam service-accounts describe "$email" \
    --project="$gcp_project" >/dev/null 2>&1; then
    return
  fi

  gcloud iam service-accounts create "$account_id" \
    --project="$gcp_project" \
    --display-name="$display_name"
}

ensure_project_role() {
  local member="$1"
  local role="$2"

  if gcloud projects get-iam-policy "$gcp_project" \
    --flatten='bindings[].members' \
    --filter="bindings.role=${role} AND bindings.members=${member}" \
    --format='value(bindings.role)' | grep -qx "$role"; then
    return
  fi

  gcloud projects add-iam-policy-binding "$gcp_project" \
    --member="$member" \
    --role="$role" \
    --condition=None \
    --quiet >/dev/null
}

ensure_project_conditional_role() {
  local member="$1"
  local role="$2"
  local title="$3"
  local expression="$4"

  if gcloud projects get-iam-policy "$gcp_project" \
    --flatten='bindings[].members' \
    --filter="bindings.role=${role} AND bindings.members=${member} AND bindings.condition.title=${title}" \
    --format='value(bindings.role)' | grep -qx "$role"; then
    return
  fi

  gcloud projects add-iam-policy-binding "$gcp_project" \
    --member="$member" \
    --role="$role" \
    --condition="expression=${expression},title=${title},description=Access only to the Accqui platform staging SQL instance" \
    --quiet >/dev/null
}

ensure_service_account_role() {
  local service_account="$1"
  local member="$2"
  local role="$3"

  if gcloud iam service-accounts get-iam-policy "$service_account" \
    --project="$gcp_project" \
    --flatten='bindings[].members' \
    --filter="bindings.role=${role} AND bindings.members=${member}" \
    --format='value(bindings.role)' | grep -qx "$role"; then
    return
  fi

  gcloud iam service-accounts add-iam-policy-binding "$service_account" \
    --project="$gcp_project" \
    --member="$member" \
    --role="$role" \
    --condition=None \
    --quiet >/dev/null
}

ensure_bucket() {
  local bucket="$1"
  local data_class="$2"

  if ! gcloud storage buckets describe "$bucket" \
    --project="$gcp_project" >/dev/null 2>&1; then
    gcloud storage buckets create "$bucket" \
      --project="$gcp_project" \
      --location="$gcp_region" \
      --uniform-bucket-level-access \
      --public-access-prevention \
      --soft-delete-duration=7d
  fi

  gcloud storage buckets update "$bucket" \
    --project="$gcp_project" \
    --uniform-bucket-level-access \
    --public-access-prevention \
    --soft-delete-duration=7d \
    --update-labels="environment=staging,system=accqui-platform,data_class=${data_class}" \
    >/dev/null

  gcloud storage buckets add-iam-policy-binding "$bucket" \
    --project="$gcp_project" \
    --member="serviceAccount:${migration_sa}" \
    --role='roles/storage.objectAdmin' \
    --quiet >/dev/null

  gcloud storage buckets add-iam-policy-binding "$bucket" \
    --project="$gcp_project" \
    --member="serviceAccount:${runtime_sa}" \
    --role='roles/storage.objectUser' \
    --quiet >/dev/null
}

ensure_sql_iam_user() {
  local email="$1"
  # PostgreSQL role names are capped at 63 characters. Cloud SQL represents a
  # service account by its email without the `.gserviceaccount.com` suffix.
  local username="${email%.gserviceaccount.com}"

  if gcloud sql users list \
    --project="$gcp_project" \
    --instance="$sql_instance" \
    --filter="name=${username}" \
    --format='value(name)' | grep -qx "$username"; then
    return
  fi

  gcloud sql users create "$username" \
    --project="$gcp_project" \
    --instance="$sql_instance" \
    --type=CLOUD_IAM_SERVICE_ACCOUNT
}

require_command gcloud
require_command grep

active_account="$(gcloud auth list --filter='status:ACTIVE' --format='value(account)')"
if [[ -z "$active_account" ]]; then
  printf 'No active gcloud account. Run gcloud auth login first.\n' >&2
  exit 1
fi

gcloud projects describe "$gcp_project" >/dev/null

gcloud services enable \
  sqladmin.googleapis.com \
  storage.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  servicenetworking.googleapis.com \
  --project="$gcp_project" \
  --quiet

ensure_service_account "$migration_sa_id" "Accqui Platform Migrator Staging"
ensure_service_account "$runtime_sa_id" "Accqui Platform Runtime Staging"

if [[ -n "$operator_member" ]]; then
  if [[ "$operator_member" != user:* && "$operator_member" != serviceAccount:* ]]; then
    printf 'ACCQUI_GCP_OPERATOR must start with user: or serviceAccount:.\n' >&2
    exit 1
  fi

  for service_account in "$migration_sa" "$runtime_sa"; do
    ensure_service_account_role \
      "$service_account" \
      "$operator_member" \
      'roles/iam.serviceAccountTokenCreator'
  done
fi

sql_condition_title="accqui-platform-staging-only"
sql_condition="resource.name == 'projects/${gcp_project}/instances/${sql_instance}' && resource.service == 'sqladmin.googleapis.com'"

for service_account in "$migration_sa" "$runtime_sa"; do
  service_account_member="serviceAccount:${service_account}"

  # Replace the initial project-wide connector grant with instance-scoped
  # connect and IAM-login grants. This keeps the Rewards instance out of scope.
  gcloud projects remove-iam-policy-binding "$gcp_project" \
    --member="$service_account_member" \
    --role='roles/cloudsql.client' \
    --condition=None \
    --quiet >/dev/null 2>&1 || true

  for role in roles/cloudsql.client roles/cloudsql.instanceUser; do
    ensure_project_conditional_role \
      "$service_account_member" \
      "$role" \
      "$sql_condition_title" \
      "$sql_condition"
  done
done

for role in roles/logging.logWriter roles/monitoring.metricWriter roles/cloudtrace.agent; do
  ensure_project_role "serviceAccount:${runtime_sa}" "$role"
done

ensure_bucket "$recruitment_bucket" "recruitment"
ensure_bucket "$property_bucket" "property-evidence"
ensure_bucket "$community_bucket" "community-content"

if ! gcloud sql instances describe "$sql_instance" \
  --project="$gcp_project" >/dev/null 2>&1; then
  gcloud sql instances create "$sql_instance" \
    --project="$gcp_project" \
    --region="$gcp_region" \
    --database-version=POSTGRES_17 \
    --edition=enterprise \
    --tier=db-custom-1-3840 \
    --availability-type=zonal \
    --network="projects/${gcp_project}/global/networks/${gcp_network}" \
    --no-assign-ip \
    --ssl-mode=ENCRYPTED_ONLY \
    --storage-type=SSD \
    --storage-size=10 \
    --storage-auto-increase \
    --backup-start-time=03:00 \
    --enable-point-in-time-recovery \
    --retained-backups-count=7 \
    --database-flags=cloudsql.iam_authentication=on \
    --deletion-protection
fi

if ! gcloud sql databases describe "$sql_database" \
  --project="$gcp_project" \
  --instance="$sql_instance" >/dev/null 2>&1; then
  gcloud sql databases create "$sql_database" \
    --project="$gcp_project" \
    --instance="$sql_instance" \
    --charset=UTF8
fi

ensure_sql_iam_user "$migration_sa"
ensure_sql_iam_user "$runtime_sa"

printf 'Accqui platform staging foundation is present.\n'
printf 'Project: %s\n' "$gcp_project"
printf 'Cloud SQL: %s / %s\n' "$sql_instance" "$sql_database"
printf 'Migration identity: %s\n' "$migration_sa"
printf 'Runtime identity: %s\n' "$runtime_sa"
printf 'Private buckets:\n  %s\n  %s\n  %s\n' \
  "$recruitment_bucket" "$property_bucket" "$community_bucket"
