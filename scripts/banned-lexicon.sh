#!/usr/bin/env bash
# Release gate: the trust lexicon Accqui must not use until the system
# truly supports it (Sprint 4 hard rule). Run before every deploy:
#   bash scripts/banned-lexicon.sh
#
# Scope: user-facing sources (marketing, record product, story, join, emails,
# portal). "verified" is checked only in record/marketing scope — the OTP
# flow legitimately says "verified" about email addresses, which the system
# does support.
set -u

FAIL=0

scan() {
  local pattern="$1"; shift
  local hits
  hits=$(grep -rniE "$pattern" "$@" 2>/dev/null \
    | grep -v "banned-lexicon" \
    | grep -v "// truth review" \
    || true)
  if [ -n "$hits" ]; then
    echo "❌ banned term /$pattern/:"
    echo "$hits"
    FAIL=1
  fi
}

# Absolute bans everywhere user-facing.
scan "sealed|cryptographic|tamper[- ]?proof|court[- ]?admissible|legally protected|certified" \
  src/components/marketing src/components/record src/components/story \
  src/app/record src/app/api/record src/lib/pdf src/app/story src/app/join src/app/beta src/app/page.tsx \
  src/app/portal src/lib/email/templates.ts

# Contextual bans — only where the record product or marketing could imply
# a capability claim.
scan "\bverified\b|\bguarantee[ds]?\b" \
  src/components/marketing src/components/record src/app/record \
  src/app/page.tsx

# Startup vocabulary (Sprint 5 brief) — banned on renter-facing pitch
# surfaces. Deliberately NOT scanned in privacy/terms, where "platform" is
# legitimate legal description.
scan "\bplatform\b|\becosystem\b|revolutionar|disrupt|AI[- ]powered|cutting[- ]edge|game[- ]chang" \
  src/components/marketing src/components/story src/components/record \
  src/app/page.tsx src/app/story src/app/join src/app/beta src/app/heard \
  src/lib/email/templates.ts

if [ "$FAIL" -eq 0 ]; then
  echo "✅ banned-lexicon scan clean"
fi
exit "$FAIL"
