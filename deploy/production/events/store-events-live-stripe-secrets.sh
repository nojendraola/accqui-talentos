#!/usr/bin/env bash
# Bundle L, step 2: store the LIVE Stripe secrets for Events in PRODUCTION Secret Manager.
#
# Run this YOURSELF, in your own terminal. Each value is typed at a hidden prompt, held
# in one shell variable and handed to gcloud on STDIN, so it never appears on a command
# line, in shell history, in a file, or in this script's output.
#
# It only ADDS secret versions and grants read access on those two secrets. It deploys
# nothing: the Events API and worker keep running exactly as they are until someone runs
# the separate `gcloud run ... update` commands.
#
# Usage:  bash deploy/production/events/store-events-live-stripe-secrets.sh
set -euo pipefail

PROJECT="accqui-rewards-production"
LOCATION="europe-west2"
KEY_SECRET="events-stripe-secret-key-prd"
HOOK_SECRET="events-stripe-webhook-secret-prd"
API_SA="accqui-events-api-prd@${PROJECT}.iam.gserviceaccount.com"
WORKER_SA="accqui-events-worker-prd@${PROJECT}.iam.gserviceaccount.com"

command -v gcloud >/dev/null || { echo "gcloud is not on PATH." >&2; exit 1; }
ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
if [ -z "$ACCOUNT" ] || [ "$ACCOUNT" = "(unset)" ]; then
  echo "No gcloud account is signed in. Run: gcloud auth login" >&2; exit 1
fi
# Check access BEFORE asking for anything, so nobody types a secret that cannot be stored.
gcloud secrets list --project="$PROJECT" --limit=1 >/dev/null 2>&1 \
  || { echo "$ACCOUNT cannot reach Secret Manager in $PROJECT. Nothing asked, nothing changed." >&2; exit 1; }
for sa in "$API_SA" "$WORKER_SA"; do
  gcloud iam service-accounts describe "$sa" --project="$PROJECT" >/dev/null 2>&1 \
    || { echo "Service account $sa not found. Nothing asked, nothing changed." >&2; exit 1; }
done

echo "Signed in as $ACCOUNT. Project $PROJECT. Input is hidden and never printed."
echo

store() { # $1 secret name, value on stdin
  if gcloud secrets describe "$1" --project="$PROJECT" >/dev/null 2>&1; then
    echo "  $1 exists; adding a new version (older versions kept)."
  else
    gcloud secrets create "$1" --replication-policy=user-managed --locations="$LOCATION" \
      --project="$PROJECT" >/dev/null
    echo "  $1 created."
  fi
  gcloud secrets versions add "$1" --data-file=- --project="$PROJECT" --format='value(name)'
}

grant() { # $1 secret, $2 service account
  gcloud secrets add-iam-policy-binding "$1" --project="$PROJECT" \
    --member="serviceAccount:$2" --role=roles/secretmanager.secretAccessor >/dev/null
  echo "  $2 may read $1."
}

# ── 1. Live restricted key ──────────────────────────────────────────────────
printf 'Stripe LIVE restricted key (rk_live_..., PaymentIntents: Write only): '
read -rs KEY; echo
case "$KEY" in
  rk_live_*) ;;
  sk_live_*) echo "  note: that is the FULL live secret key. A restricted rk_live_ key is safer;"
             printf '  store the full key anyway? [y/N] '; read -r ok; [ "$ok" = "y" ] || { unset KEY; echo "No change made."; exit 1; } ;;
  *_test_*)  unset KEY; echo "REFUSED: that is a TEST key. This is production." >&2; exit 1 ;;
  *)         unset KEY; echo "REFUSED: expected a key beginning rk_live_ or sk_live_." >&2; exit 1 ;;
esac
# Ask Stripe which account this key belongs to, and whether it can take payments.
# The key goes to curl on STDIN (-K -), never on its command line.
ACCT_JSON="$(printf 'user = "%s:"\n' "$KEY" | curl -sS -m 20 -K - https://api.stripe.com/v1/account || true)"
python3 - "$ACCT_JSON" <<'PY'
import json, sys
try: a = json.loads(sys.argv[1])
except Exception: print("  Could not ask Stripe about this key."); sys.exit(0)
if "error" in a:
    print("  Stripe answered:", a["error"].get("type"), "-", a["error"].get("message", "")[:160])
    print("  (a restricted key without Account read access cannot answer this; that alone is fine)")
else:
    name = (a.get("settings", {}).get("dashboard", {}) or {}).get("display_name") or (a.get("business_profile") or {}).get("name")
    print(f"  Account {a.get('id')}  name: {name}  country: {a.get('country')}")
    print(f"  charges_enabled: {a.get('charges_enabled')}   payouts_enabled: {a.get('payouts_enabled')}")
    if not a.get("charges_enabled"):
        print("  WARNING: this account CANNOT take live payments yet. Finish activation in Stripe first.")
PY
printf 'Store this key and continue to the webhook secret? [y/N] '; read -r go
[ "$go" = "y" ] || { unset KEY; echo "Nothing stored."; exit 0; }
V1="$(printf %s "$KEY" | store "$KEY_SECRET")"; unset KEY
echo "  stored as version ${V1##*/}"

# ── 2. Webhook signing secret, from the live endpoint you created ───────────
printf 'Webhook signing secret for the live Events endpoint (whsec_...): '
read -rs HOOK; echo
case "$HOOK" in
  whsec_development_only) unset HOOK; echo "REFUSED: that is the local simulator secret." >&2; exit 1 ;;
  whsec_*) ;;
  *) unset HOOK; echo "REFUSED: expected a value beginning whsec_." >&2; exit 1 ;;
esac
V2="$(printf %s "$HOOK" | store "$HOOK_SECRET")"; unset HOOK
echo "  stored as version ${V2##*/}"

# ── 3. Least privilege: each account reads only what it mounts ──────────────
grant "$KEY_SECRET"  "$API_SA"
grant "$KEY_SECRET"  "$WORKER_SA"
grant "$HOOK_SECRET" "$API_SA"

echo
echo "Done. Key version ${V1##*/}, webhook version ${V2##*/}. Nothing was deployed."
echo "Tell Claude these two version NUMBERS (not the values) for the update commands."
