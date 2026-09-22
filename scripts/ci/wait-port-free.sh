#!/usr/bin/env bash
# Wait until nothing is listening on a port, so a Playwright step cannot talk to
# a web server left over from the PREVIOUS step (with that step's environment).
#
# Why: on 21 September 2026 every scanner test in one CI attempt found the staff
# scanning page as a 404, which is what the preceding "staff administration"
# step's server returns, because that step does not configure scanner staff
# sign-in. Playwright hides the dev server's stdout, so "port in use" was never
# visible. This makes the condition visible, and fails instead of testing the
# wrong server.
set -euo pipefail
PORT="${1:-3000}"; TIMEOUT="${2:-30}"
for _ in $(seq 1 "$TIMEOUT"); do
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then echo "port $PORT is free"; exit 0; fi
  sleep 1
done
echo "::error::port $PORT is still in use after ${TIMEOUT}s: a web server from an earlier step is still running"
(command -v ss >/dev/null && ss -ltnp "sport = :$PORT") || (command -v lsof >/dev/null && lsof -nP -iTCP:"$PORT" -sTCP:LISTEN) || true
exit 1
