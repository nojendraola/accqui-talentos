#!/usr/bin/env bash
# Put a Stripe TEST secret key into Secret Manager, without it ever being
# visible anywhere it could persist.
#
# ── WHERE THE VALUE GOES, AND WHERE IT NEVER GOES ───────────────────────────
# It is typed at a prompt with echo disabled, held in one shell variable, and
# written to `gcloud` on STDIN. It therefore never appears in:
#
#   * a command line      (argv is world-readable via `ps` on a shared machine)
#   * shell history       (nothing is typed as a command)
#   * a file on disk      (no temp file is created)
#   * this script's output, or any log
#
# The one place it lands is the Secret Manager version this creates.
#
# ── WHAT IT REFUSES ─────────────────────────────────────────────────────────
# A live key. The Events service refuses `sk_live_` at runtime too, but a live
# key should never reach a staging secret in the first place — the refusal
# belongs at the point of entry, not only at the point of use.
#
# Usage:  bash local/store-stripe-test-key.sh

set -euo pipefail

PROJECT="accqui-rewards-staging"
SECRET="events-stripe-secret-key"
LOCATION="europe-west2"

# This task uses its OWN gcloud configuration, so the shell's active
# configuration (usually `default`) is left exactly as it is — no global account
# or project is selected or changed by running this. Override only if you keep
# these credentials somewhere else.
export CLOUDSDK_ACTIVE_CONFIG_NAME="${CLOUDSDK_ACTIVE_CONFIG_NAME:-accqui-events-readonly}"

command -v gcloud >/dev/null || { echo "gcloud is not on PATH." >&2; exit 1; }

# ── PREFLIGHT, BEFORE ASKING FOR ANYTHING ───────────────────────────────────
# Never make someone type a secret that cannot then be stored. The first
# version of this script prompted first and failed afterwards on an unselected
# account, which is a good way to teach people to re-enter credentials.
ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
if [ -z "${ACCOUNT}" ] || [ "${ACCOUNT}" = "(unset)" ]; then
  echo "No active account in gcloud configuration '${CLOUDSDK_ACTIVE_CONFIG_NAME}'." >&2
  echo "Configurations available:" >&2
  gcloud config configurations list --format='value(name)' 2>/dev/null | sed 's/^/  /' >&2
  echo "Re-run with the one holding your Google sign-in, e.g." >&2
  echo "  CLOUDSDK_ACTIVE_CONFIG_NAME=<name> bash local/store-stripe-test-key.sh" >&2
  exit 1
fi

if ! gcloud secrets list --project="${PROJECT}" --limit=1 >/dev/null 2>&1; then
  echo "Account ${ACCOUNT} cannot reach Secret Manager in ${PROJECT}." >&2
  echo "Nothing was asked for and nothing was changed." >&2
  exit 1
fi

echo "Storing a Stripe TEST secret key in ${SECRET} (project ${PROJECT})."
echo "Signed in as ${ACCOUNT} via configuration '${CLOUDSDK_ACTIVE_CONFIG_NAME}'."
echo "Input is hidden. Nothing is echoed, logged or written to disk."
echo

# -s disables echo; -r keeps backslashes literal. The trailing echo restores
# the newline the hidden prompt swallowed.
printf 'Stripe test secret key (sk_test_...): '
read -rs STRIPE_KEY
echo

[ -n "${STRIPE_KEY}" ] || { echo "Nothing entered. No change made." >&2; exit 1; }

# Validate by PREFIX only. The key itself is never printed, and the error
# messages below deliberately quote no part of it.
case "${STRIPE_KEY}" in
  sk_live_*|rk_live_*)
    echo "REFUSED: that is a LIVE key. Staging takes test keys only." >&2
    unset STRIPE_KEY
    exit 1 ;;
  sk_test_*|rk_test_*) ;;
  *)
    echo "REFUSED: expected a key beginning sk_test_ (or rk_test_)." >&2
    unset STRIPE_KEY
    exit 1 ;;
esac

# Create the secret only if it is missing. An existing secret keeps every
# version it already has — this ADDS one and changes nothing else, and no other
# secret in the project is touched.
if gcloud secrets describe "${SECRET}" --project="${PROJECT}" >/dev/null 2>&1; then
  echo "Secret ${SECRET} exists; adding a new version (existing versions kept)."
else
  echo "Secret ${SECRET} does not exist; creating it."
  gcloud secrets create "${SECRET}" \
    --replication-policy=user-managed --locations="${LOCATION}" \
    --project="${PROJECT}" >/dev/null
fi

# STDIN, not an argument. `printf %s` adds no trailing newline, which would
# otherwise become part of the secret and fail authentication in a way that is
# tedious to diagnose.
VERSION="$(printf %s "${STRIPE_KEY}" \
  | gcloud secrets versions add "${SECRET}" --data-file=- \
      --project="${PROJECT}" --format='value(name)')"
unset STRIPE_KEY

echo
echo "Stored as version: ${VERSION##*/}"
echo "The value was not printed and is not in your shell history."
