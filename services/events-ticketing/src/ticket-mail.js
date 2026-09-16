// Ticket delivery adapters.
//
// ── NOTHING HERE SENDS EMAIL ────────────────────────────────────────────────
// The only implementation is a DEVELOPMENT CAPTURE: it writes the message it
// would have sent to a file, so a person can open it in a browser. No provider
// is integrated, no network call is made, and nothing reaches an inbox. A real
// provider is future work, and `resolveTicketMailer` returns null until then.
//
// A delivery is never entitlement. A failure here changes delivery state only;
// the tickets already exist in the database and in My tickets.

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function createDevelopmentMailCapture({ directory, failEveryAttempt = false }) {
  return Object.freeze({
    kind: "development-capture",
    directory,
    async send({ orderId, subject, html, text, to }) {
      if (failEveryAttempt) {
        throw new Error("Development mail capture was told to fail (EVENTS_DEV_MAIL_CAPTURE_FAIL=true)");
      }
      // The file name is built from a validated UUID only, so it cannot escape
      // the capture directory.
      if (!UUID.test(orderId)) throw new Error("Refusing to capture mail for a malformed order id");
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const write = (name, body) => {
        const target = join(directory, name);
        const temp = `${target}.${process.pid}.tmp`;
        writeFileSync(temp, body, { mode: 0o600 });
        renameSync(temp, target);
        return target;
      };
      write(`${orderId}.json`, JSON.stringify({
        capturedAt: new Date().toISOString(),
        notSent: "Development capture. This message was NOT sent to anyone.",
        to, subject, text,
      }, null, 2));
      const ref = write(`${orderId}.html`, html);
      return { ref };
    },
  });
}

/**
 *   production                               -> null (no provider exists)
 *   EVENTS_DEV_MAIL_CAPTURE_DIR set, or
 *   EVENTS_DEV_TICKET_ISSUANCE="true"        -> development capture
 *   otherwise                                -> null
 */
export function resolveTicketMailer(env = process.env) {
  if (env.NODE_ENV === "production") return null;
  const configured = env.EVENTS_DEV_MAIL_CAPTURE_DIR?.trim();
  if (!configured && env.EVENTS_DEV_TICKET_ISSUANCE !== "true") return null;
  return createDevelopmentMailCapture({
    directory: configured || join(homedir(), ".accqui-local", "mail"),
    failEveryAttempt: env.EVENTS_DEV_MAIL_CAPTURE_FAIL === "true",
  });
}

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Refunds and cancellations are handled manually; the message only says where to
// write, never eligibility or timelines. Same address as the website
// (src/components/events/RefundContact.tsx).
export const REFUND_CONTACT_EMAIL = "ola@accqui.com";
const REFUND_CONTACT_LINE = `For refund or cancellation requests, please email ${REFUND_CONTACT_EMAIL}.`;

/** Render the message from STORED tickets. It deliberately carries no QR
 *  credential: a forwarded email must not be a set of tickets. */
export function renderTicketEmail({ order, event, tickets, myTicketsUrl }) {
  const when = event.startsAt ? new Date(event.startsAt).toUTCString() : "";
  const subject = `[TEST] Your tickets for ${event.title}`;
  const lines = tickets.map((t) => `Ticket ${t.ordinal} of ${tickets.length} — reference ${t.reference}`);
  const text = [
    "DEVELOPMENT TEST MESSAGE — not sent, not valid for entry.",
    "",
    `Your ${tickets.length === 1 ? "ticket is" : `${tickets.length} tickets are`} ready for ${event.title}.`,
    when, [event.venueName, event.venueCity].filter(Boolean).join(", "),
    "",
    ...lines,
    "",
    `Show the codes from My tickets: ${myTicketsUrl}`,
    `Order ${order.id}`,
    "",
    REFUND_CONTACT_LINE,
  ].join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(subject)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:560px;margin:24px auto;color:#10162f">
<p style="background:#fff4d6;border:1px solid #e0b64a;padding:10px;border-radius:8px"><b>Development test message.</b> Captured locally and NOT sent. These tickets are signed with a development key and are not valid for entry.</p>
<h1 style="font-size:22px">Your tickets for ${escape(event.title)}</h1>
<p>${escape(when)}<br>${escape([event.venueName, event.venueCity].filter(Boolean).join(", "))}</p>
<ul>${tickets.map((t) => `<li>Ticket ${t.ordinal} of ${tickets.length} — reference <code>${escape(t.reference)}</code></li>`).join("")}</ul>
<p>Your QR codes are in <a href="${escape(myTicketsUrl)}">My tickets</a>. They are not included in this email, so forwarding it does not share your tickets.</p>
<p style="color:#667">Order ${escape(order.id)}</p>
<p>For refund or cancellation requests, please email <a href="mailto:${REFUND_CONTACT_EMAIL}">${REFUND_CONTACT_EMAIL}</a>.</p>
</body></html>`;
  return { subject, text, html };
}
