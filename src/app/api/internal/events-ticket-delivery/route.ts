import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
// POST /api/internal/events-ticket-delivery — send ONE ticket email.
//
// The Events booking service is a separate process with a single runtime
// dependency (`pg`). It holds no provider credential and does not know what
// Resend is. This route is the whole of its access to email, and it is scoped
// to exactly one template.
//
// ── AUTHENTICATION: ITS OWN CREDENTIAL, NOT CRON_SECRET ────────────────────
// The other `/api/internal/*` routes are called by Netlify scheduled functions
// with `CRON_SECRET`. That credential also drains the email outbox and reaps
// property media, so handing it to the Events worker would widen what a
// compromised worker could do far past sending one email. This route takes
// `EVENTS_MAIL_INTERNAL_TOKEN` and nothing else, compared in constant time.
//
// ── NARROW ON PURPOSE ──────────────────────────────────────────────────────
// The template key is hard-coded. A caller cannot choose which email to send,
// cannot supply HTML, and cannot send to an arbitrary list: one address, one
// template, one order. The body carries FACTS; the message is rendered here by
// the shared registry, so a ticket email gets the same branding, legal footer
// and admin-editable copy as every other Accqui email.
//
// ── SUPPRESSION IS NEVER BYPASSED, AND NEVER ASSUMED ──────────────────────
// An address that has bounced or complained stays suppressed. The caller is
// told so explicitly and records it; nothing here overrides the provider's
// list, and there is no flag to.
//
// And if the list cannot be READ, this route sends nothing. `isSuppressed`
// fails open, which is correct for the campaign paths because they also filter
// suppressed addresses in their eligibility query — a second line of defence
// this route does not have. Here the lookup is the only check, so a failed read
// answering "not suppressed" would send to a bounced or complaining address on
// the first attempt. `unavailable` is answered 503, the caller treats a refusal
// as definitely-not-sent, and the delivery retries with backoff.
//
// Disabled by default: without both the token and EVENTS_MAIL_ENABLED="true"
// this answers 503 and sends nothing.

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { sendTemplateWithResult } from "@/lib/email/resend";
import { suppressionStatus } from "@/lib/email/suppression";
import { isLiveTicketing, ticketEmailLabel } from "@/lib/events/live-ticketing";
import { ticketQrMatrix } from "@/components/events/ticket-qr-matrix";

// Uses node:crypto and the provider SDK.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEMPLATE = "events-tickets" as const;

/** Constant-time compare that does not leak length through an early return. */
function tokenMatches(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    // Still compare something of equal length, so timing does not separate
    // "wrong length" from "wrong value".
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TICKET_CREDENTIAL = /^ACQT1\.(?:DEV|PRD)\.(?:dev|prd)-[0-9a-f]{16}\.[0-9a-f-]{36}\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{86}$/;

export async function POST(request: Request) {
  if (!isEventsSurfaceEnabled()) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const expected = process.env.EVENTS_MAIL_INTERNAL_TOKEN?.trim();
  const enabled = process.env.EVENTS_MAIL_ENABLED === "true";
  if (!expected || expected.length < 24 || !enabled) {
    // Loud, not silent: the caller retries and a person can see it is off.
    return NextResponse.json(
      { outcome: "unavailable", message: "Ticket delivery is not enabled on this deployment." },
      { status: 503 },
    );
  }

  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!presented || !tokenMatches(presented, expected)) {
    return NextResponse.json({ outcome: "refused" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ outcome: "invalid", message: "Body must be JSON." }, { status: 400 });
  }

  const to = typeof body.to === "string" ? body.to.trim() : "";
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  const vars = (body.vars ?? {}) as Record<string, unknown>;
  const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined;

  if (!EMAIL.test(to) || to.length > 320 || !orderId) {
    return NextResponse.json(
      { outcome: "invalid", message: "A recipient and an order id are required." },
      { status: 422 },
    );
  }

  const references = Array.isArray(vars.ticketReferences) ? vars.ticketReferences : [];
  const credentials = Array.isArray(vars.ticketCredentials) ? vars.ticketCredentials : [];
  // Same quantity bound as Events allocation/orders (migration 009), never the
  // guest basket limit. Refuse partial or malformed sets rather than dropping a ticket.
  if (!Number.isSafeInteger(vars.ticketCount) || (vars.ticketCount as number) < 1
    || (vars.ticketCount as number) > 1_000_000 || credentials.length !== vars.ticketCount
    || credentials.length !== references.length
    || references.some((value) => typeof value !== "string" || !/^[0-9A-F]{5}-[0-9A-F]{5}$/i.test(value))
    || credentials.some((value) => typeof value !== "string" || !TICKET_CREDENTIAL.test(value))) {
    return NextResponse.json(
      { outcome: "invalid", message: "Issued ticket credentials are required for email delivery." },
      { status: 422 },
    );
  }

  const ticketQrs = credentials.map((_, index) => ({
    reference: references[index], contentId: `accqui-ticket-${index + 1}`,
  }));
  // Bound QR rendering concurrency independently of the allowed order size.
  const renderAttachment = async (credential: string, index: number) => {
    const qr = ticketQrMatrix(credential);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${qr.path}" fill="#101425"/></svg>`;
    return {
      filename: `accqui-ticket-${index + 1}.png`,
      content: await sharp(Buffer.from(svg)).resize({ width: 720, height: 720, fit: "fill" }).png().toBuffer(),
      contentType: "image/png",
      contentId: ticketQrs[index].contentId,
    };
  };
  const safeVars: Record<string, unknown> = { ...vars, ticketQrs };
  delete safeVars.ticketCredentials;

  // The suppression list wins. A previous bounce or complaint means this
  // address does not get mail, and a ticket email is not an exception —
  // continuing to send to a dead or complaining address is how a sending
  // domain's reputation is lost for everybody.
  const suppression = await suppressionStatus(to);
  if (suppression === "suppressed") {
    return NextResponse.json({ outcome: "suppressed" }, { status: 200 });
  }
  if (suppression === "unavailable") {
    // We do not know, so we do not send. 503 rather than 502: this is a
    // temporary inability to decide, not a failed send. The Events mailer
    // reads any non-OK response as definitely-not-sent, so the delivery stays
    // recoverable — it retries with backoff and, if it never clears, abandons
    // into the attention queue for a person. Nothing is recorded as sent,
    // nothing is recorded as failed, and no message goes out on a guess.
    return NextResponse.json(
      {
        outcome: "unavailable",
        message:
          "The suppression list could not be read, so delivery is deferred rather than risking a send to a suppressed address.",
      },
      { status: 503 },
    );
  }

  const attachments: Awaited<ReturnType<typeof renderAttachment>>[] = [];
  for (let offset = 0; offset < credentials.length; offset += 4) {
    attachments.push(...await Promise.all(credentials.slice(offset, offset + 4)
      .map((credential, index) => renderAttachment(credential, offset + index))));
  }

  const result = await sendTemplateWithResult(
    TEMPLATE,
    to,
    {
      ...safeVars,
      // Never claim production by accident. Unmarked only on the live site AND
      // only when the service says every ticket is PRODUCTION; an explicit
      // EVENTS_MAIL_ENVIRONMENT_LABEL still overrides. (It used to default to
      // "[TEST] " everywhere, so production needed an empty environment value
      // to send a clean subject.)
      environmentLabel: process.env.EVENTS_MAIL_ENVIRONMENT_LABEL
        ?? ticketEmailLabel({ live: isLiveTicketing(), ticketsTrustDomain: vars.ticketsTrustDomain }),
    },
    {
      entityType: "events_order",
      entityId: orderId,
      // Passed to the provider. It covers the retry-after-a-lost-response case
      // within the provider's own window; it is NOT an unlimited guarantee, and
      // the caller's delivery state is what prevents a much later repeat.
      idempotencyKey,
      attachments,
    },
  );

  if (result.outcome === "sent") {
    return NextResponse.json(
      { outcome: "accepted", providerMessageId: result.providerMessageId },
      { status: 200 },
    );
  }
  if (result.outcome === "skipped") {
    // No key, or an administrator disabled the template. Nothing was sent, and
    // saying "accepted" would be a lie the caller would record.
    return NextResponse.json(
      { outcome: "unavailable", message: `Nothing was sent (${result.reason}).` },
      { status: 503 },
    );
  }
  return NextResponse.json({ outcome: "failed", message: result.error }, { status: 502 });
}

/** Anything but POST. Stated explicitly so a stray GET cannot look like a send. */
export function GET() {
  return NextResponse.json({ outcome: "refused" }, { status: 405 });
}
