#!/usr/bin/env bash
# Seed one published event, through the service's own staff API.
#
# Through the API, not by INSERTing rows. Direct inserts skip the validation,
# the audit trail and the inventory row, and produce an event that looks right
# and behaves wrongly. This creates a DRAFT and publishes it, exactly as an
# administrator would.
#
# Repeatable: run it as often as you like. Each run creates a new event and
# prints its id. Nothing is overwritten and nothing accumulates that matters.
#
# Requires the booking service to be running (local/bin/README or §5 of
# docs/LOCAL_STRIPE_HANDOFF.md).
#
# Usage:  set -a; . local/env/events.env; set +a
#         local/bin/03-seed.sh
set -euo pipefail

BASE="${EVENTS_API_BASE:-http://127.0.0.1:${PORT:-8100}}"
TOKEN="${EVENTS_DEV_STAFF_TOKEN:-}"

if [ -z "$TOKEN" ]; then
  echo "EVENTS_DEV_STAFF_TOKEN is not set. Source local/env/events.env first:" >&2
  echo "    set -a; . local/env/events.env; set +a" >&2
  exit 1
fi
if ! curl -fsS "$BASE/health/ready" >/dev/null 2>&1; then
  echo "The booking service is not answering at $BASE." >&2
  echo "Start it first — see docs/LOCAL_STRIPE_HANDOFF.md step 5." >&2
  exit 1
fi

# £12.00 regular, £10.00 floor, 50 seats. Those are the numbers the website's
# worked example uses: three tickets with the maximum points come to £30.00 and
# 1,200 points, which is what the product brief describes.
#
# maxPerAccount is 50 rather than 6 ON PURPOSE. The Playwright payment suite
# books several times as one development member, and a per-account refusal
# partway through a test run looks exactly like a payment bug. A real event
# would use a small number.
CREATED=$(curl -fsS -X POST "$BASE/v1/staff/events" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{
    "title": "Northern Quarter Live",
    "description": "A local music night, used for local development.",
    "venueName": "Band on the Wall", "venueAddress": "25 Swan Street", "venueCity": "Manchester",
    "startsAt": "2027-03-05T19:30:00.000Z", "endsAt": "2027-03-05T23:00:00.000Z",
    "timezone": "Europe/London", "entryConditions": ["Over 18s only"],
    "regularPence": 1200, "minimumPence": 1000, "maxPerAccount": 50, "allocation": 50
  }')

EVENT_ID=$(printf '%s' "$CREATED" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).id))')

curl -fsS -X POST "$BASE/v1/staff/events/$EVENT_ID/transitions" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"to":"PUBLISHED"}' >/dev/null

cat <<SUMMARY

Published: Northern Quarter Live
  id     $EVENT_ID
  price  £12.00 regular, £10.00 floor, 50 seats

Open it at:
  http://localhost:3000/app/events/$EVENT_ID

Use localhost, not 127.0.0.1, unless next.config.ts lists the host you use in
allowedDevOrigins — it does list both, but other tooling may not.
SUMMARY
