#!/usr/bin/env bash
# Staging-only helper for the Phase A checks. Run it yourself, in your terminal.
#
# Signs in the two synthetic staging accounts exactly as the website does
# (Supabase password sign-in on the STAGING project), then calls the STAGING
# Events API with that session. Passwords come from Secret Manager into shell
# variables and are never printed; session tokens are never printed either.
#
#   check                 READ-ONLY. Both accounts, customer 2's points, customer 1's grants.
#   grant-door EVENT_ID   Give customer 1 the EVENT_MANAGER and SCANNER_OPERATOR roles on ONE
#                         event (there is no screen for this; the API is the only way).
#   abandon ORDER_ID      Staff: cancel the order's open Stripe TEST payment, then release the
#                         order as PAYMENT_ABANDONED (no screen exists for either). Prints the
#                         order and both accounts' points before and after.
#   close-sales EVENT_ID  As customer 1 (EVENT_MANAGER on that event): close sales. Same call as the door page's button.
#   points                READ-ONLY. Both accounts' points now.
#   order ORDER_ID        READ-ONLY. One order's status, points, tickets, and both accounts' points.
set -euo pipefail
P=accqui-rewards-staging
SUPABASE_URL=https://jikothqjmoefpmqukeup.supabase.co
SUPABASE_KEY=sb_publishable_i1UOCI-rDm7qg3tVSbrJZg_M-X72nxd   # publishable, not a secret
API=https://accqui-events-api-stg-872601241637.europe-west2.run.app
C1=events-staging-customer-1@staging.accqui.test   # holds EVENTS_ADMIN (staff)
C2=events-staging-customer-2@staging.accqui.test   # plain customer

# Node is installed through nvm here, which a plain `bash` does not load.
NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then NODE="$(ls -d "$HOME"/.nvm/versions/node/v22*/bin/node 2>/dev/null | tail -1)"; fi
[ -x "$NODE" ] || { echo "Node 22 was not found (looked on PATH and in ~/.nvm)." >&2; exit 1; }

PW1="$(gcloud secrets versions access latest --secret=events-staging-customer-1-password --project=$P)"
PW2="$(gcloud secrets versions access latest --secret=events-staging-customer-2-password --project=$P)"
export PW1 PW2 SUPABASE_URL SUPABASE_KEY API C1 C2

CMD="${1:-}" ARG="${2:-}" "$NODE" --input-type=module <<'JS'
const { SUPABASE_URL, SUPABASE_KEY, API, C1, C2, PW1, PW2, CMD, ARG } = process.env;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
async function signIn(email, password) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: SUPABASE_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email, password }) });
  const b = await r.json();
  if (!r.ok || !b.access_token) throw new Error(`sign-in failed for ${email}: HTTP ${r.status} ${b.error_description ?? b.msg ?? ""}`);
  return b.access_token;
}
async function call(token, method, path, body) {
  const r = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json",
    ...(method === "POST" ? { "idempotency-key": `phase-a-${crypto.randomUUID()}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}
const show = (label, v) => console.log(`${label}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
const staff = await signIn(C1, PW1);
const customer = await signIn(C2, PW2);
const pointsOf = async (token) => { const r = await call(token, "GET", "/v1/me/points"); return r.status === 200
  ? { confirmed: r.body.confirmed, spendable: r.body.spendable, held: r.body.held } : { http: r.status, code: r.body?.code }; };
const points = () => pointsOf(customer);
const bothPoints = async () => ({ customer1: await pointsOf(staff), customer2: await pointsOf(customer) });

if (CMD === "check") {
  show("customer 1 signed in", C1); show("customer 2 signed in", C2);
  const admin = await call(staff, "GET", "/v1/staff/administration");
  show("customer 1 as Events staff", admin.status === 200
    ? { http: 200, actorRef: admin.body.actor.ref, source: admin.body.actor.source,
        grants: admin.body.grants.map((g) => ({ ref: g.memberRef ?? g.staffRef ?? g.member_ref, role: g.role, active: g.active ?? !g.revokedAt })) }
    : admin);
  const denied = await call(customer, "GET", "/v1/staff/administration");
  show("customer 2 as Events staff (must be refused)", { http: denied.status, code: denied.body?.code });
  show("customer 2 points", await points());
  const doorRoles = await call(staff, "GET", "/v1/event-staff/me");
  show("customer 1 door roles now", doorRoles.status === 200 ? doorRoles.body : { http: doorRoles.status, code: doorRoles.body?.code });
} else if (CMD === "order") {
  if (!UUID.test(ARG)) throw new Error("usage: order ORDER_ID");
  const r = await call(staff, "GET", `/v1/staff/orders/${ARG}`);
  if (r.status !== 200) throw new Error(`order not readable: ${JSON.stringify(r)}`);
  const o = r.body.order;
  show("order", { status: o.status, quantity: o.quantity, pointsApplied: o.pointsApplied, payablePence: o.payablePence,
    pointsHoldStatus: o.pointsHoldStatus, fulfilmentStatus: o.fulfilmentStatus, releasedReason: o.releasedReason, owner: o.memberRef });
  show("tickets", r.body.tickets.map((t) => ({ reference: t.reference, validForEntry: t.validForEntry, label: t.label,
    notValidForEntry: t.entryRevocation ? { note: t.entryRevocation.note, doorPack: t.entryRevocation.doorPack?.message } : null })));
  show("points", await bothPoints());
} else if (CMD === "close-sales") {
  if (!UUID.test(ARG)) throw new Error("usage: close-sales EVENT_ID");
  const r = await call(staff, "POST", `/v1/event-staff/events/${ARG}/close-sales`);
  show("close sales (as customer 1, EVENT_MANAGER)", { http: r.status, status: r.body?.status, salesClosedAt: r.body?.salesClosedAt ?? r.body?.event?.salesClosedAt, code: r.body?.code, message: r.body?.message });
  show("closed at (UK time)", new Date().toLocaleString("en-GB", { timeZone: "Europe/London" }));
} else if (CMD === "points") {
  show("points", await bothPoints());
} else if (CMD === "grant-door") {
  if (!UUID.test(ARG)) throw new Error("usage: grant-door EVENT_ID");
  const admin = await call(staff, "GET", "/v1/staff/administration");
  const ref = admin.body?.actor?.ref;
  if (!ref) throw new Error(`could not read customer 1's reference: ${JSON.stringify(admin)}`);
  for (const role of ["EVENT_MANAGER", "SCANNER_OPERATOR"]) {
    const r = await call(staff, "POST", `/v1/staff/events/${ARG}/staff-grants`, { staffRef: ref, role });
    show(`grant ${role} to ${ref}`, { http: r.status, body: r.body });
  }
} else if (CMD === "abandon") {
  if (!UUID.test(ARG)) throw new Error("usage: abandon ORDER_ID");
  const before = await call(staff, "GET", `/v1/staff/orders/${ARG}`);
  if (before.status !== 200) throw new Error(`order not readable: ${JSON.stringify(before)}`);
  const memberRef = before.body.order.memberRef;
  show("order before", { status: before.body.order.status, pointsApplied: before.body.order.pointsApplied, pointsHoldStatus: before.body.order.pointsHoldStatus });
  show("points before", await bothPoints());
  const cancel = await call(staff, "POST", `/v1/staff/orders/${ARG}/payment/cancel`, { memberRef });
  show("cancel the open Stripe test payment", { http: cancel.status, body: cancel.body });
  const release = await call(staff, "POST", `/v1/staff/orders/${ARG}/release`, { memberRef, reason: "PAYMENT_ABANDONED" });
  show("release the order", { http: release.status, status: release.body?.status, code: release.body?.code, message: release.body?.message });
  await new Promise((r) => setTimeout(r, 5000));
  const after = await call(staff, "GET", `/v1/staff/orders/${ARG}`);
  show("order after", { status: after.body?.order?.status, releasedReason: after.body?.order?.releasedReason, pointsHoldStatus: after.body?.order?.pointsHoldStatus });
  show("points after", await bothPoints());
} else {
  console.log("usage: staging-session.sh check | points | order ORDER_ID | grant-door EVENT_ID | close-sales EVENT_ID | abandon ORDER_ID");
}
JS
