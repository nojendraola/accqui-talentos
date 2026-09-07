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

# Like scan(), but drops pure code-comment lines before judging. Used for the
# recruitment/"movement" vocabulary where the WORD legitimately survives inside
# code comments and identifiers (e.g. "Mission brand" brand note, the
# prefers-reduced-motion JSDoc, the "no startup vocabulary" provenance note) —
# only the rendered renter/contributor-facing copy is a real violation. The
# comment heuristic strips lines whose first non-space char begins a `//`, `/*`
# or `*` (JSDoc continuation) comment. JSX `{/* … */}` comment bodies start with
# `*`/`/*` once trimmed, so they're covered too.
scan_no_comments() {
  local pattern="$1"; shift
  local hits
  hits=$(grep -rniE "$pattern" "$@" 2>/dev/null \
    | grep -v "banned-lexicon" \
    | grep -v "// truth review" \
    | grep -vE ':[0-9]+:[[:space:]]*(//|/?\*)' \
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
# surfaces.
#
# 2026-09-07: "platform" REMOVED from this list. The homepage rebuild (Aug 2026:
# "refactor product around three core journeys" → "make playful experience the
# canonical homepage") adopted "The renter intelligence platform" as the product
# framing, with a "Platform" nav item and "Explore the platform" doors. That is a
# deliberate positioning decision, not startup puffery, and it had left main red
# on this gate since 30 Aug. The word stays out of the record product (see the
# capability-claim scan above, which is unchanged).
scan "\becosystem\b|revolutionar|disrupt|AI[- ]powered|cutting[- ]edge|game[- ]chang" \
  src/components/marketing src/components/story src/components/record \
  src/app/page.tsx src/app/story src/app/join src/app/beta src/app/heard \
  src/lib/email/templates.ts

# Mission/movement + recruitment framing (Sprints 5–8 voice: listening-first,
# never startup/movement/recruitment language in renter- or contributor-facing
# copy). Contributor door is "Help build Accqui", never "Join the team / our
# mission / the movement", "We're hiring".
#
# 2026-09-07: "careers" REMOVED from this list. Careers is now a real section of
# the product (/careers, "Careers, connected." on the homepage, the "Careers" nav
# link, /join redirecting to /careers), so the word is a route name, not a
# recruitment pitch. The pitch phrases ("join us", "we're hiring", "join the
# team", "team accqui", "change the world") stay banned.
#
# Word boundaries are load-bearing: \bmission\b must NOT match "submission",
# \bmovement\b must NOT match "movements" / the <ClosingMovement> component name
# / "prefers-reduced-motion", \bstartup\b must NOT match "startups". Pure code
# comments are stripped (scan_no_comments) so retained provenance notes survive:
#   - the "Mission brand" route comment in src/app/beta/page.tsx
#   - the prefers-reduced-motion JSDoc in marketing/play/Toolkit.tsx
#   - the "no startup vocabulary / no startup story" notes in landingContent.ts
# The application flow's FACTUAL question "…started, a startup before?" lives in
# src/components/join/flow/screens.ts, which is deliberately OUT of scope here.
# "platform"/"ecosystem"/"disrupt"/"revolutionar" already covered above (with the
# privacy/terms legal carve-out via scope); not repeated.
scan_no_comments \
  "\bmission\b|\bmovement\b|\brevolution\b|\bstartup\b|join us|we'?re hiring|we are hiring|change the world|team accqui|join the team" \
  src/components/marketing src/components/story src/components/record \
  src/app/page.tsx src/app/story src/app/join src/app/beta src/app/heard \
  src/app/community src/app/feedback src/app/portal src/app/waitlist-actions.ts \
  src/lib/email/templates.ts

if [ "$FAIL" -eq 0 ]; then
  echo "✅ banned-lexicon scan clean"
fi
exit "$FAIL"
