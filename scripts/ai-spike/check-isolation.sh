#!/usr/bin/env bash
# §46 — mechanically prove the spike cannot touch renter media.
#
# The spike sends media to a third party. The one thing that must be impossible
# is for that media to be a real person's home, so this is a check, not a habit.
set -uo pipefail
S=scripts/ai-spike/vertex-gemini-spike.ts
FAIL=0

check() { # name, pattern
  # Strip `//` comments FIRST, then grep. Filtering after `grep -n` never works:
  # the line-number prefix means the line no longer starts with `//`, so the
  # file's own explanation of what it must not do reads as a violation.
  local hits
  hits=$(sed 's,//.*,,' "$S" | grep -nE "$2" || true)
  if [ -n "$hits" ]; then
    echo "  ❌ $1"; echo "$hits" | sed 's/^/       /'; FAIL=1
  else
    echo "  ✓  $1"
  fi
}

echo "spike isolation:"
check "no Supabase client"        'supabase|createClient|SUPABASE'
check "no service role key"       'SERVICE_ROLE|service_role'
check "no property_media access"  'property_media|property_ai_|property_findings'
check "no .env read"              '\.env'
check "no DB import"              'from "@/lib/supabase|lib/supabase'

echo ""
echo "fixture directory the spike reads:"
grep -n 'const FIXTURES' "$S" | sed 's/^/  /'
echo "  contents (must be synthetic only):"
ls tests/fixtures/ai-spike | sed 's/^/    /'

exit $FAIL
