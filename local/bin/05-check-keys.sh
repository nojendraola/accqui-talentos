#!/usr/bin/env bash
# Are the Stripe keys configured, test-mode, and in the right files?
#
# ── THE RULE THIS SCRIPT OBEYS ──────────────────────────────────────────────
# It NEVER prints a key, a fragment of a key, or anything a key could be
# reconstructed from. It reports a shape and a verdict, nothing else. A script
# that "helpfully" echoed the last four characters would put those four
# characters in your terminal history, your scrollback, and any screenshot of
# either — so it does not.
#
# What it checks:
#   1. each value is present in the file that process actually reads;
#   2. each value is TEST mode, by prefix — `sk_test_`, `pk_test_`, `whsec_`;
#   3. no LIVE key anywhere, which is a hard failure;
#   4. the secret key is not in `.env.local`, where it would be compiled into
#      the page and served to every visitor;
#   5. nothing containing a key is staged for commit.
#
# Usage:  local/bin/05-check-keys.sh
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 1

EVENTS_ENV="local/env/events.env"
WEBSITE_ENV=".env.local"
problems=0
warnings=0

pass()  { printf '  \033[32mOK\033[0m    %s\n' "$1"; }
fail()  { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; problems=$((problems + 1)); }
warn()  { printf '  \033[33mnote\033[0m  %s\n' "$1"; warnings=$((warnings + 1)); }

# Read one uncommented KEY=value from a file. Returns the value on stdout; the
# caller must never echo it. Handles optional surrounding quotes.
value_of() {
  [ -f "$1" ] || return 1
  sed -n "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*//p" "$1" \
    | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}

# Classify without revealing. Prints one word.
classify() {
  case "$1" in
    "")                       echo "absent" ;;
    *REPLACE*|*replace*)      echo "placeholder" ;;
    sk_test_*)                echo "test-secret" ;;
    sk_live_*)                echo "LIVE-secret" ;;
    rk_test_*)                echo "test-restricted" ;;
    rk_live_*)                echo "LIVE-restricted" ;;
    pk_test_*)                echo "test-publishable" ;;
    pk_live_*)                echo "LIVE-publishable" ;;
    whsec_development_only)   echo "simulator" ;;
    whsec_*)                  echo "webhook-secret" ;;
    *)                        echo "unrecognised" ;;
  esac
}

echo "Stripe key check — no value is ever printed."
echo

# ── 1. The secret key: Events service, local/env/events.env ─────────────────
echo "Events service  ($EVENTS_ENV)"
if [ ! -f "$EVENTS_ENV" ]; then
  fail "$EVENTS_ENV does not exist. Copy it from $EVENTS_ENV.example"
else
  sk="$(value_of "$EVENTS_ENV" STRIPE_SECRET_KEY)"
  case "$(classify "$sk")" in
    absent)          warn "STRIPE_SECRET_KEY not set — still on the simulator, which is fine until you want Stripe" ;;
    placeholder)     fail "STRIPE_SECRET_KEY is still the REPLACE_ME placeholder" ;;
    test-secret)     pass "STRIPE_SECRET_KEY is a TEST secret key" ;;
    test-restricted) pass "STRIPE_SECRET_KEY is a TEST restricted key" ;;
    LIVE-*)          fail "STRIPE_SECRET_KEY IS A LIVE KEY. Stop. Remove it and roll it in the Dashboard" ;;
    *)               fail "STRIPE_SECRET_KEY does not look like a Stripe secret key" ;;
  esac

  wh="$(value_of "$EVENTS_ENV" STRIPE_WEBHOOK_SECRET)"
  case "$(classify "$wh")" in
    absent)          warn "STRIPE_WEBHOOK_SECRET not set — set it to what 'stripe listen' prints" ;;
    placeholder)     fail "STRIPE_WEBHOOK_SECRET is still the REPLACE_ME placeholder" ;;
    webhook-secret)  pass "STRIPE_WEBHOOK_SECRET has the right shape" ;;
    *)               fail "STRIPE_WEBHOOK_SECRET does not look like a whsec_ value" ;;
  esac

  # The simulator and real Stripe must not both be on. The service would resolve
  # Stripe and ignore the simulator settings, which is confusing rather than
  # dangerous — but confusing is how you end up reporting the wrong thing.
  devpay="$(value_of "$EVENTS_ENV" EVENTS_DEV_PAYMENTS)"
  if [ "$devpay" = "true" ] && [ -n "$sk" ]; then
    warn "EVENTS_DEV_PAYMENTS=true AND a Stripe key are both set. Comment out the simulator lines"
  fi
  if [ -z "$devpay" ] && [ -z "$sk" ]; then
    fail "No payment provider at all: neither EVENTS_DEV_PAYMENTS=true nor STRIPE_SECRET_KEY"
  fi
fi

# ── 2. The publishable key: website, .env.local ─────────────────────────────
echo
echo "Website  ($WEBSITE_ENV)"
if [ ! -f "$WEBSITE_ENV" ]; then
  fail "$WEBSITE_ENV does not exist. Copy it from local/env/website.env.local.example"
else
  pk="$(value_of "$WEBSITE_ENV" NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)"
  case "$(classify "$pk")" in
    absent)            warn "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY not set — the Payment Element cannot mount without it" ;;
    placeholder)       fail "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is still the REPLACE_ME placeholder" ;;
    test-publishable)  pass "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a TEST publishable key" ;;
    LIVE-publishable)  fail "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY IS A LIVE KEY" ;;
    *)                 fail "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY does not look like a pk_ value" ;;
  esac

  # THE ONE THAT MATTERS MOST. Anything NEXT_PUBLIC_ is compiled into the page
  # and served to every visitor. A secret key here is a disclosed secret key,
  # and grepping the whole file catches it whatever variable name it hides under.
  if grep -qE '(^|[^A-Za-z0-9_])(sk|rk)_(test|live)_' "$WEBSITE_ENV" 2>/dev/null; then
    fail "A SECRET KEY APPEARS IN $WEBSITE_ENV. Remove it and roll it in the Dashboard now — anything in this file reaches the browser"
  else
    pass "no secret key in $WEBSITE_ENV"
  fi
fi

# ── 3. Nothing with a key in it is about to be committed ────────────────────
echo
echo "Git"
tracked=0
for f in "$EVENTS_ENV" "$WEBSITE_ENV" local/env/rewards.env local/env/worker.env; do
  if git ls-files --error-unmatch "$f" >/dev/null 2>&1; then
    fail "$f is TRACKED by git. It must not be. Run: git rm --cached $f"
    tracked=1
  fi
done
[ "$tracked" = 0 ] && pass "no populated env file is tracked"

if git diff --cached 2>/dev/null | grep -qE '(sk|rk)_(test|live)_|whsec_[A-Za-z0-9]{16,}|pk_live_'; then
  fail "A KEY IS STAGED FOR COMMIT. Unstage it: git reset HEAD -- <file>"
else
  pass "nothing key-shaped is staged"
fi

# ── Verdict ─────────────────────────────────────────────────────────────────
echo
if [ "$problems" -gt 0 ]; then
  echo "$problems problem(s). Fix them before starting the services."
  exit 1
fi
if [ "$warnings" -gt 0 ]; then
  echo "Nothing wrong, $warnings thing(s) not configured yet. Test mode only, no live key present."
  exit 0
fi
echo "All checks passed. Test mode only, no live key present, no secret where the browser could see it."
