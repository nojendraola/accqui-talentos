// Ticket delivery adapters.
//
// Two adapters, and the default is still the one that sends nothing.
//
//   development-capture  writes the message to a file. NOTHING is sent.
//   website              posts to the Accqui website's internal ticket-delivery
//                        route, which owns the only email provider integration
//                        in this system (Resend) along with its templates,
//                        suppression list and send log.
//
// THIS SERVICE HAS NO PROVIDER CREDENTIAL and no provider SDK. It does not know
// what Resend is. It holds one internal token for one narrow route, which is
// the smallest thing that could work and keeps the service's single runtime
// dependency (`pg`) intact.
//
// Real sending is OFF unless `EVENTS_MAIL_TRANSPORT=website` is set explicitly.
// There is no fallback between the adapters: a misconfigured website transport
// fails and retries, and never quietly writes a file instead.
//
// A delivery is never entitlement. A failure here changes delivery state only;
// the tickets already exist in the database and in My tickets.

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * A failed send attempt, and whether anybody can say what happened.
 *
 *   "not-sent"  the message was definitely not accepted. Safe to retry.
 *   "unknown"   it may have been accepted. A retry inside the provider's
 *               idempotency window is still safe because the provider
 *               recognises the repeat; after that window it is a coin toss,
 *               and the delivery is escalated instead of guessed.
 */
export class MailAttemptError extends Error {
  constructor(message, certainty = "unknown") {
    super(message);
    this.name = "MailAttemptError";
    this.certainty = certainty;
  }
}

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
 * Post one ticket email to the website's internal route.
 *
 * The website renders it from the shared template registry and sends it
 * through the single Resend choke point, so a ticket email gets the same
 * branding, the same legal footer, the same admin-editable copy, the same
 * suppression rules and the same send log as every other Accqui email.
 *
 * ── ON IDEMPOTENCY, HONESTLY ───────────────────────────────────────────────
 * `idempotencyKey` is stable per order and is passed to the provider. That
 * covers the failure that actually happens: the provider accepted the message
 * and the response was lost, so this retries and the provider recognises the
 * repeat. It is NOT an unlimited guarantee — providers expire idempotency keys
 * (Resend's window is documented in hours, not for ever), so a retry long
 * afterwards could produce a second email. What prevents that here is the
 * LOCAL state: once a delivery is ACCEPTED, `deliver()` returns early and never
 * calls this again. Both together, neither claimed alone.
 */
export function createWebsiteMailer({ endpoint, token, timeoutMs = 15_000, fetchImpl = fetch }) {
  if (!endpoint || !token) throw new Error("A website mail endpoint and token are required");
  return Object.freeze({
    kind: "website",
    endpoint,
    async send({ orderId, deliveryId, to, subject, text, html, idempotencyKey, vars }) {
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // A dedicated credential for this one route. NOT the cron secret:
            // a credential that also drains the outbox and reaps media is a
            // wider blast radius than sending one email needs.
            authorization: `Bearer ${token}`,
            accept: "application/json",
          },
          body: JSON.stringify({ orderId, deliveryId, to, subject, text, html, idempotencyKey, vars }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (cause) {
        // NO RESPONSE. The request may have arrived and the message may have
        // been sent; we cannot tell from here. `certainty: "unknown"` is what
        // stops a later retry being blind — see `deliver()`.
        //
        // A connection REFUSED is different: nothing was read, so nothing was
        // sent. That one is safely retryable.
        const refused = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(String(cause?.message ?? cause));
        throw new MailAttemptError(
          `The website mail endpoint could not be reached: ${cause?.message ?? cause}`,
          refused ? "not-sent" : "unknown");
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The route answered. It only reports acceptance on success, so a
        // refusal means this message was not accepted — definitely.
        throw new MailAttemptError(
          `The website mail endpoint refused (${response.status}): ${body?.message ?? "no detail"}`,
          "not-sent");
      }
      if (body?.outcome === "suppressed") return { outcome: "suppressed" };
      if (body?.outcome === "accepted" && body?.providerMessageId) {
        return { outcome: "accepted", providerMessageId: body.providerMessageId };
      }
      // An OK response that claims nothing useful is NOT an acceptance — and it
      // is not a clean failure either. The route returned 200, so it may well
      // have sent something; recording either "sent" or "not sent" would be a
      // guess.
      throw new MailAttemptError(
        `The website mail endpoint returned an unusable answer: ${JSON.stringify(body).slice(0, 200)}`,
        "unknown");
    },
  });
}

/**
 *   EVENTS_MAIL_TRANSPORT="website"          -> the website route (REAL sending)
 *   production, without that                 -> null (nothing can send)
 *   EVENTS_DEV_MAIL_CAPTURE_DIR set, or
 *   EVENTS_DEV_TICKET_ISSUANCE="true"        -> development capture
 *   otherwise                                -> null
 *
 * The website transport is the only one that can be selected in production, and
 * it must be named explicitly. Nothing here reads a provider key.
 */
export function resolveTicketMailer(env = process.env) {
  if (env.EVENTS_MAIL_TRANSPORT === "website") {
    return createWebsiteMailer({
      endpoint: env.EVENTS_MAIL_ENDPOINT?.trim(),
      token: env.EVENTS_MAIL_INTERNAL_TOKEN?.trim(),
    });
  }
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
export const REFUND_CONTACT_EMAIL = "support@accqui.com";
const REFUND_CONTACT_LINE = `For refund or cancellation requests, please email ${REFUND_CONTACT_EMAIL}.`;

/**
 * The facts the website's template needs, and nothing else.
 *
 * Events sends VARIABLES, not finished HTML, so the message is rendered by the
 * shared template registry — same branding, same legal footer, same
 * admin-editable copy as every other Accqui email. The local render below is
 * kept for the development capture, which has no template system.
 *
 * The buyer asked for their issued tickets by email. Each production ticket's
 * signed credential is sent only to the internal website mail route, which
 * turns it into a CID-bound QR attachment; it is never printed in copy or logs.
 */
/** The start time as the venue's clock shows it. A buyer reads "19:00" for a
 *  19:00 event, not "18:00 GMT" because it is summer (toUTCString did that). */
export function eventWhenText(event) {
  if (!event.startsAt) return "";
  const zone = event.timezone || "Europe/London";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(event.startsAt));
}

export function eventEndsText(event) {
  if (!event.endsAt) return "";
  const zone = event.timezone || "Europe/London";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(event.endsAt));
}

function paidText(order) {
  const amount = Number(order.payablePence);
  if (!Number.isSafeInteger(amount)) return "";
  return new Intl.NumberFormat("en-GB", {
    style: "currency", currency: String(order.currency || "GBP").toUpperCase(),
  }).format(amount / 100);
}

export function ticketEmailVars({ order, event, tickets, ticketUrl, myTicketsUrl, attendeeName, isGuest = false }) {
  const destination = ticketUrl || myTicketsUrl;
  return {
    attendeeName: attendeeName ?? "",
    eventTitle: event.title,
    eventWhen: eventWhenText(event),
    eventEnds: eventEndsText(event),
    // The website labels the subject [TEST] unless EVERY ticket is PRODUCTION,
    // so a mis-configured signer on the production site still says test.
    ticketsTrustDomain: tickets.length > 0 && tickets.every((t) => t.trustDomain === "PRODUCTION")
      ? "PRODUCTION" : "DEVELOPMENT",
    venueName: event.venueName ?? "",
    venueAddress: event.venueAddress ?? "",
    venueCity: event.venueCity ?? "",
    ticketCount: tickets.length,
    ticketReferences: tickets.map((t) => t.reference),
    ticketCredentials: tickets.map((t) => t.credential),
    ticketUrl: destination,
    // Compatibility for older website templates during a rolling deployment.
    myTicketsUrl: destination,
    isGuest,
    amountPaid: paidText(order),
    orderReference: order.id,
    supportEmail: REFUND_CONTACT_EMAIL,
  };
}

/** Render the development-capture copy from stored tickets. Hosted delivery
 * renders scannable QR attachments in the website mail route. */
export function renderTicketEmail({ order, event, tickets, ticketUrl, myTicketsUrl, attendeeName, isGuest = false }) {
  const when = eventWhenText(event);
  const destination = ticketUrl || myTicketsUrl;
  const greeting = attendeeName ? `Hi ${attendeeName},` : "Hi,";
  const subject = `[TEST] Your tickets for ${event.title}`;
  const lines = tickets.map((t) => `Ticket ${t.ordinal} of ${tickets.length} — reference ${t.reference}`);
  const text = [
    "DEVELOPMENT TEST MESSAGE — not sent, not valid for entry.",
    "",
    greeting,
    "",
    `Your ${tickets.length === 1 ? "ticket is" : `${tickets.length} tickets are`} ready for ${event.title}.`,
    when, [event.venueName, event.venueCity].filter(Boolean).join(", "),
    "",
    ...lines,
    "",
    isGuest ? `Keep these references for check-in. Event details: ${destination}` : `Show the codes from My tickets: ${destination}`,
    `Order ${order.id}`,
    "",
    REFUND_CONTACT_LINE,
  ].join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(subject)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:560px;margin:24px auto;color:#10162f">
<p style="background:#fff4d6;border:1px solid #e0b64a;padding:10px;border-radius:8px"><b>Development test message.</b> Captured locally and NOT sent. These tickets are signed with a development key and are not valid for entry.</p>
<h1 style="font-size:22px">Your tickets for ${escape(event.title)}</h1>
<p>${escape(greeting)}</p>
<p>${escape(when)}<br>${escape([event.venueName, event.venueCity].filter(Boolean).join(", "))}</p>
<ul>${tickets.map((t) => `<li>Ticket ${t.ordinal} of ${tickets.length} — reference <code>${escape(t.reference)}</code></li>`).join("")}</ul>
<p>${isGuest ? `Keep this email and the references above for check-in. <a href="${escape(destination)}">View event details</a>.` : `Your QR codes are in <a href="${escape(destination)}">My tickets</a>. They are not included in this email, so forwarding it does not share your tickets.`}</p>
<p style="color:#667">Order ${escape(order.id)}</p>
<p>For refund or cancellation requests, please email <a href="mailto:${REFUND_CONTACT_EMAIL}">${REFUND_CONTACT_EMAIL}</a>.</p>
</body></html>`;
  return { subject, text, html };
}
