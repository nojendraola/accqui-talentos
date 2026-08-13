#!/usr/bin/env bash
# Fail if evaluation media has become tracked by git.
#
# Directory-scoped ON PURPOSE. `tests/fixtures/ai-spike/` holds small SYNTHETIC
# fixtures that are committed deliberately and must keep working; a repo-wide
# "no .jpg" rule would either break them or get switched off. This checks the one
# place real contributed media can land.
set -uo pipefail
cd "$(dirname "$0")/../.."

TRACKED=$(git ls-files 'evaluation-data' | grep -Ei '\.(jpg|jpeg|png|heic|heif|webp|mp4|mov|webm|avi|mkv|m4v)$' || true)
if [ -n "$TRACKED" ]; then
  echo "❌ evaluation media is TRACKED BY GIT:"
  echo "$TRACKED" | sed 's/^/   /'
  echo "   Remove from the index (git rm --cached) before committing."
  exit 1
fi

STAGED=$(git diff --cached --name-only 2>/dev/null | grep '^evaluation-data/' \
  | grep -Ei '\.(jpg|jpeg|png|heic|heif|webp|mp4|mov|webm|avi|mkv|m4v)$' || true)
if [ -n "$STAGED" ]; then
  echo "❌ evaluation media is STAGED:"; echo "$STAGED" | sed 's/^/   /'; exit 1
fi

echo "✓ no evaluation media tracked or staged"
