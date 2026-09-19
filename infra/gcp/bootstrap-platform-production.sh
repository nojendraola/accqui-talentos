#!/usr/bin/env bash

set -euo pipefail

# Provision only the isolated production *platform* foundation. This script
# does not import data, configure Identity Platform, deploy Cloud Run, set
# secrets, or enable any application authority flag. It never targets the
# Rewards Cloud SQL instance/database.

readonly project_id="${ACCQUI_GCP_PROJECT:-accqui-rewards-production}"
readonly project_number="${ACCQUI_GCP_PROJECT_NUMBER:-351995872901}"
readonly region="${ACCQUI_GCP_REGION:-europe-west2}"
readonly network_name="${ACCQUI_GCP_NETWORK:-accqui-rewards-production}"
readonly approval="${ACCQUI_PRODUCTION_FOUNDATION_APPROVED:-}"
readonly operator_member="${ACCQUI_GCP_OPERATOR:-}"

readonly instance_name="accqui-platform-production"
readonly database_name="accqui_platform"
readonly private_network="projects/${project_id}/global/networks/${network_name}"
readonly migration_sa_id="accqui-platform-migrate-prod"
readonly runtime_sa_id="accqui-platform-runtime-prod"
readonly migration_sa="${migration_sa_id}@${project_id}.iam.gserviceaccount.com"
readonly runtime_sa="${runtime_sa_id}@${project_id}.iam.gserviceaccount.com"
readonly sql_condition_title="accqui-platform-production-only"
readonly sql_condition="resource.name == 'projects/${project_id}/instances/${instance_name}' && resource.service == 'sqladmin.googleapis.com'"

readonly -a bucket_names=(
  "accqui-platform-production-recruitment-${project_number}"
  "accqui-platform-production-property-${project_number}"
  "accqui-platform-production-community-${project_number}"
)
readonly -a bucket_classes=(
  "recruitment"
  "property-evidence"
  "community-content"
)
fail() {
  printf 'Production platform bootstrap refused: %s\n' "$1" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command is unavailable: $1"
}

require_safe_identifier() {
  local label="$1"
  local value="$2"
  [[ "$value" =~ ^[a-z][a-z0-9-]{3,62}$ ]] || fail "${label} is invalid"
}

assert_authority_flags_default_off() {
  local name value
  for name in \
    ACCQUI_BEARER_IDENTITY_MODE \
    ACCQUI_PLATFORM_REPOSITORY_MODE \
    ACCQUI_OBJECT_STORE_MODE \
    ACCQUI_AUTHORISATION_CONTEXT_MODE; do
    value="${!name:-}"
    if [[ -n "$value" && "$value" != "supabase" ]]; then
      fail "${name} must be unset or supabase during foundation provisioning"
    fi
  done
}

ensure_service_account() {
  local account_id="$1"
  local display_name="$2"
  local email="${account_id}@${project_id}.iam.gserviceaccount.com"

  if gcloud iam service-accounts describe "$email" \
    --project="$project_id" --format='value(email)' >/dev/null 2>&1; then
    return
  fi

  gcloud iam service-accounts create "$account_id" \
    --project="$project_id" \
    --display-name="$display_name" \
    --quiet >/dev/null
}

project_role_present() {
  local member="$1"
  local role="$2"
  gcloud projects get-iam-policy "$project_id" \
    --flatten='bindings[].members' \
    --filter="bindings.role=${role} AND bindings.members=${member}" \
    --format='value(bindings.role)' | grep -Fqx "$role"
}

ensure_project_role() {
  local member="$1"
  local role="$2"
  if gcloud projects get-iam-policy "$project_id" --format=json | jq -e \
    --arg member "$member" \
    --arg role "$role" \
    'any(.bindings[]?;
      .role == $role and
      (.condition == null) and
      any(.members[]?; . == $member))' >/dev/null; then
    return
  fi
  gcloud projects add-iam-policy-binding "$project_id" \
    --member="$member" \
    --role="$role" \
    --condition=None \
    --quiet >/dev/null
}

ensure_project_conditional_role() {
  local member="$1"
  local role="$2"
  local policy_json
  policy_json="$(gcloud projects get-iam-policy "$project_id" --format=json)"

  if jq -e \
    --arg member "$member" \
    --arg role "$role" \
    --arg title "$sql_condition_title" \
    --arg expression "$sql_condition" \
    'any(.bindings[]?;
      .role == $role and
      .condition.title == $title and
      .condition.expression == $expression and
      any(.members[]?; . == $member))' \
    <<<"$policy_json" >/dev/null; then
    return
  fi

  if jq -e \
    --arg member "$member" \
    --arg role "$role" \
    'any(.bindings[]?;
      .role == $role and any(.members[]?; . == $member))' \
    <<<"$policy_json" >/dev/null; then
    fail "an unexpected ${role} binding exists for a production platform service account"
  fi

  gcloud projects add-iam-policy-binding "$project_id" \
    --member="$member" \
    --role="$role" \
    --condition="expression=${sql_condition},title=${sql_condition_title},description=Access only to the Accqui production platform SQL instance" \
    --quiet >/dev/null
}

ensure_service_account_role() {
  local service_account="$1"
  local member="$2"
  local role="$3"

  if gcloud iam service-accounts get-iam-policy "$service_account" \
    --project="$project_id" \
    --flatten='bindings[].members' \
    --filter="bindings.role=${role} AND bindings.members=${member}" \
    --format='value(bindings.role)' | grep -Fqx "$role"; then
    return
  fi

  gcloud iam service-accounts add-iam-policy-binding "$service_account" \
    --project="$project_id" \
    --member="$member" \
    --role="$role" \
    --condition=None \
    --quiet >/dev/null
}

assert_no_forbidden_project_roles() {
  local policy_json
  policy_json="$(gcloud projects get-iam-policy "$project_id" --format=json)"
  if jq -e \
    --arg migration "serviceAccount:${migration_sa}" \
    --arg runtime "serviceAccount:${runtime_sa}" \
    'any(.bindings[]?;
      (.members // [] | any(. == $migration or . == $runtime)) and
      (.role == "roles/owner" or
       .role == "roles/editor" or
       .role == "roles/secretmanager.secretAccessor" or
       (.role | endswith(".admin"))))' \
    <<<"$policy_json" >/dev/null; then
    fail "a production platform service account has a forbidden project-level Owner, Editor, Admin or Secret Accessor role"
  fi
}

ensure_bucket_binding() {
  local bucket_uri="$1"
  local member="$2"
  local role="$3"

  if gcloud storage buckets get-iam-policy "$bucket_uri" \
    --format=json | jq -e \
      --arg member "$member" \
      --arg role "$role" \
      'any(.bindings[]?; .role == $role and any(.members[]?; . == $member))' \
      >/dev/null; then
    return
  fi

  gcloud storage buckets add-iam-policy-binding "$bucket_uri" \
    --project="$project_id" \
    --member="$member" \
    --role="$role" \
    --quiet >/dev/null
}

ensure_private_bucket() {
  local bucket_name="$1"
  local data_class="$2"
  local bucket_uri="gs://${bucket_name}"

  if ! gcloud storage buckets describe "$bucket_uri" \
    --project="$project_id" >/dev/null 2>&1; then
    gcloud storage buckets create "$bucket_uri" \
      --project="$project_id" \
      --location="$region" \
      --uniform-bucket-level-access \
      --public-access-prevention \
      --soft-delete-duration=14d \
      --quiet >/dev/null
  fi

  gcloud storage buckets update "$bucket_uri" \
    --project="$project_id" \
    --uniform-bucket-level-access \
    --public-access-prevention \
    --soft-delete-duration=14d \
    --update-labels="environment=production,system=accqui-platform,data_class=${data_class}" \
    --quiet >/dev/null

  local bucket_json
  local expected_region
  expected_region="$(printf '%s' "$region" | tr '[:lower:]' '[:upper:]')"
  bucket_json="$(gcloud storage buckets describe "$bucket_uri" --project="$project_id" --format=json)"
  jq -e \
    --arg region "$expected_region" \
    '.location == $region and
     .uniform_bucket_level_access == true and
     .public_access_prevention == "enforced" and
     .soft_delete_policy.retentionDurationSeconds == "1209600"' \
    <<<"$bucket_json" >/dev/null || fail "bucket ${bucket_name} is not private and region-bound"

  if gcloud storage buckets get-iam-policy "$bucket_uri" --format=json | jq -e \
    'any(.bindings[]?.members[]?; . == "allUsers" or . == "allAuthenticatedUsers")' \
    >/dev/null; then
    fail "bucket ${bucket_name} contains a public IAM principal"
  fi

  ensure_bucket_binding "$bucket_uri" \
    "serviceAccount:${migration_sa}" 'roles/storage.objectAdmin'
  ensure_bucket_binding "$bucket_uri" \
    "serviceAccount:${runtime_sa}" 'roles/storage.objectUser'
}

assert_existing_sql_controls() {
  local instance_json="$1"
  jq -e \
    --arg name "$instance_name" \
    --arg region "$region" \
    --arg network "$private_network" \
    '.name == $name and
     .region == $region and
     .databaseVersion == "POSTGRES_17" and
     .settings.availabilityType == "REGIONAL" and
     .settings.deletionProtectionEnabled == true and
     .settings.storageAutoResize == true and
     .settings.backupConfiguration.enabled == true and
     .settings.backupConfiguration.pointInTimeRecoveryEnabled == true and
     (.settings.backupConfiguration.backupRetentionSettings.retainedBackups >= 14) and
     .settings.ipConfiguration.ipv4Enabled == false and
     .settings.ipConfiguration.privateNetwork == $network and
     .settings.ipConfiguration.sslMode == "ENCRYPTED_ONLY"' \
    <<<"$instance_json" >/dev/null || \
    fail "existing Cloud SQL instance does not satisfy the production control baseline"
}

ensure_sql_instance() {
  local instance_json
  if instance_json="$(gcloud sql instances describe "$instance_name" \
    --project="$project_id" --format=json 2>/dev/null)"; then
    assert_existing_sql_controls "$instance_json"
    return
  fi

  gcloud sql instances create "$instance_name" \
    --project="$project_id" \
    --region="$region" \
    --database-version=POSTGRES_17 \
    --edition=enterprise \
    --tier=db-custom-1-3840 \
    --availability-type=REGIONAL \
    --network="$private_network" \
    --no-assign-ip \
    --ssl-mode=ENCRYPTED_ONLY \
    --storage-type=SSD \
    --storage-size=10 \
    --storage-auto-increase \
    --backup-start-time=03:00 \
    --enable-point-in-time-recovery \
    --retained-backups-count=14 \
    --database-flags=cloudsql.iam_authentication=on \
    --deletion-protection \
    --quiet >/dev/null

  instance_json="$(gcloud sql instances describe "$instance_name" \
    --project="$project_id" --format=json)"
  assert_existing_sql_controls "$instance_json"
}

ensure_sql_database() {
  if gcloud sql databases describe "$database_name" \
    --project="$project_id" --instance="$instance_name" >/dev/null 2>&1; then
    return
  fi
  gcloud sql databases create "$database_name" \
    --project="$project_id" \
    --instance="$instance_name" \
    --charset=UTF8 \
    --quiet >/dev/null
}

ensure_sql_iam_user() {
  local email="$1"
  local username="${email%.gserviceaccount.com}"

  if gcloud sql users list \
    --project="$project_id" \
    --instance="$instance_name" \
    --filter="name=${username}" \
    --format='value(name)' | grep -Fqx "$username"; then
    return
  fi

  gcloud sql users create "$username" \
    --project="$project_id" \
    --instance="$instance_name" \
    --type=CLOUD_IAM_SERVICE_ACCOUNT \
    --quiet >/dev/null
}

require_command gcloud
require_command grep
require_command jq

[[ "$approval" == "I_APPROVE_PRODUCTION_FOUNDATION" ]] || \
  fail "set ACCQUI_PRODUCTION_FOUNDATION_APPROVED=I_APPROVE_PRODUCTION_FOUNDATION after reviewing the plan"
[[ "${ACCQUI_PLATFORM_ENVIRONMENT:-production}" == "production" ]] || \
  fail "ACCQUI_PLATFORM_ENVIRONMENT must be production"
[[ "$database_name" != *rewards* && "$instance_name" != *rewards* ]] || \
  fail "platform resources must not use the Rewards database boundary"
[[ "$project_number" =~ ^[0-9]{6,20}$ ]] || fail "project number is invalid"
require_safe_identifier "project id" "$project_id"
require_safe_identifier "region" "$region"
require_safe_identifier "network" "$network_name"
assert_authority_flags_default_off

if [[ -n "$operator_member" && \
  "$operator_member" != user:* && \
  "$operator_member" != serviceAccount:* ]]; then
  fail "ACCQUI_GCP_OPERATOR must be one exact user: or serviceAccount: member"
fi

[[ -n "$(gcloud auth list --filter='status:ACTIVE' --format='value(account)' 2>/dev/null)" ]] || \
  fail "no active gcloud account"
gcloud projects describe "$project_id" --format='value(projectId)' >/dev/null

gcloud services enable \
  sqladmin.googleapis.com \
  storage.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  servicenetworking.googleapis.com \
  --project="$project_id" \
  --quiet >/dev/null

ensure_service_account "$migration_sa_id" "Accqui Platform Migrator Production"
ensure_service_account "$runtime_sa_id" "Accqui Platform Runtime Production"

if [[ -n "$operator_member" ]]; then
  ensure_service_account_role "$migration_sa" "$operator_member" \
    'roles/iam.serviceAccountTokenCreator'
  ensure_service_account_role "$runtime_sa" "$operator_member" \
    'roles/iam.serviceAccountTokenCreator'
fi

assert_no_forbidden_project_roles

for service_account in "$migration_sa" "$runtime_sa"; do
  member="serviceAccount:${service_account}"

  # A pre-existing unconditional connector/login grant would include the
  # Rewards instance. Remove only that exact unsafe binding before installing
  # the instance-conditioned grants.
  for role in roles/cloudsql.client roles/cloudsql.instanceUser; do
    gcloud projects remove-iam-policy-binding "$project_id" \
      --member="$member" \
      --role="$role" \
      --condition=None \
      --quiet >/dev/null 2>&1 || true
    ensure_project_conditional_role "$member" "$role"
  done
done

for role in roles/logging.logWriter roles/monitoring.metricWriter roles/cloudtrace.agent; do
  ensure_project_role "serviceAccount:${runtime_sa}" "$role"
done

for index in "${!bucket_names[@]}"; do
  ensure_private_bucket "${bucket_names[$index]}" "${bucket_classes[$index]}"
done

ensure_sql_instance
ensure_sql_database
ensure_sql_iam_user "$migration_sa"
ensure_sql_iam_user "$runtime_sa"
assert_no_forbidden_project_roles

printf 'Production platform foundation is present; no authority flag was enabled.\n'
printf 'Cloud SQL boundary: %s / %s (separate from Rewards)\n' \
  "$instance_name" "$database_name"
printf 'Private bucket count: %s\n' "${#bucket_names[@]}"
printf 'Production service-account count: 2\n'
