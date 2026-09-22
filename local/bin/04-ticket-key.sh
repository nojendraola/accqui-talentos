#!/usr/bin/env bash
# Create the DEVELOPMENT ticket signing key, if it does not exist yet.
#
# ECDSA P-256, PKCS#8 PEM, mode 600, in ~/.accqui-local/keys — OUTSIDE the
# repository, so it cannot be committed. `99-stop.sh --destroy` removes it with
# the rest of the local data.
#
# What it signs are TEST tickets. The key id is derived from the public key and
# registered in the DEVELOPMENT trust domain, which a production verifier is
# built to refuse. Never copy this key anywhere hosted, and never reuse it.
#
# The private key is never printed. The script prints the path and the
# lines to add to local/env/events.env.
#
# Usage:  local/bin/04-ticket-key.sh
set -euo pipefail

ACCQUI_LOCAL_DIR="${ACCQUI_LOCAL_DIR:-$HOME/.accqui-local}"
KEY_DIR="$ACCQUI_LOCAL_DIR/keys"
KEY_FILE="$KEY_DIR/ticket-signing-development.pem"

umask 077
mkdir -p "$KEY_DIR"
chmod 700 "$KEY_DIR"

if [ -f "$KEY_FILE" ]; then
  echo "Reusing the development ticket signing key in $KEY_FILE"
else
  node -e '
    const { generateKeyPairSync } = require("node:crypto");
    const { writeFileSync } = require("node:fs");
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    writeFileSync(process.argv[1], privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  ' "$KEY_FILE"
  echo "Created a development ticket signing key in $KEY_FILE"
fi

cat <<SUMMARY

Add to local/env/events.env (the service and the worker both read it):

  EVENTS_DEV_TICKET_ISSUANCE=true
  EVENTS_DEV_TICKET_SIGNING_KEY_FILE=$KEY_FILE
  EVENTS_DEV_MAIL_CAPTURE_DIR=$ACCQUI_LOCAL_DIR/mail

Then restart the Events service and the worker. Their first log line names the
key id; the private key is never logged.
SUMMARY
