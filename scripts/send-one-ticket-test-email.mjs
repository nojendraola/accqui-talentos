#!/usr/bin/env node
// Send ONE authorised test ticket email, and nothing else.
//
// ── WHAT THIS IS ───────────────────────────────────────────────────────────
// The product owner authorised exactly one test send on 19 September 2026, to
// ola@accqui.com, with the [TEST] prefix retained (`docs/DECISIONS.md`). This
// script is that send, written down so the act is reviewable before it happens
// and auditable afterwards — rather than a sequence of commands typed once.
//
// It is NOT a way to enable ticket email. It sends one message, to one address,
// and refuses every other address by construction.
//
// ── IT NEVER SEES A SECRET IT SHOULD NOT ───────────────────────────────────
// `RESEND_API_KEY` is read from the environment you run it in. It is never
// printed, never written to a file, and never passed on a command line where a
// shell history would keep it.
//
// Usage:
//   RESEND_API_KEY=... \
//   RESEND_FROM_EMAIL='Accqui <hello@mail.accqui.com>' \
//   node scripts/send-one-ticket-test-email.mjs
//
//   --dry-run   render and check everything, send nothing (default is a real
//               send, because that is what was authorised)

import { EMAIL_TEMPLATES } from "../src/lib/email/templates.ts";

/** The ONLY address this script will send to. Authorised explicitly; anything
 *  else is a different decision and needs a different one. */
const AUTHORISED_RECIPIENT = "ola@accqui.com";

/** The verified sending subdomain. The code default is the APEX domain, which
 *  is not verified, so an unset from-address is refused here rather than
 *  bounced by the provider. */
const VERIFIED_SENDING_DOMAIN = "mail.accqui.com";

const dryRun = process.argv.includes("--dry-run");

const apiKey = process.env.RESEND_API_KEY;
if (!apiKey && !dryRun) {
  console.error(
    "RESEND_API_KEY is not set.\n\n"
    + "Set it in your shell for this one command — do not paste it into a chat,\n"
    + "commit it, or add it to a .env file in the repository.");
  process.exit(2);
}

const from = process.env.RESEND_FROM_EMAIL?.trim();
if (!from) {
  console.error(
    "RESEND_FROM_EMAIL is not set.\n\n"
    + `It must be an address on the verified subdomain, e.g.\n`
    + `  RESEND_FROM_EMAIL='Accqui <hello@${VERIFIED_SENDING_DOMAIN}>'\n\n`
    + "The application's default is hello@accqui.com — the apex domain, which is\n"
    + "NOT the one Resend verified, so leaving this unset would send from an\n"
    + "unverified domain.");
  process.exit(2);
}
if (!from.includes(VERIFIED_SENDING_DOMAIN)) {
  console.error(
    `RESEND_FROM_EMAIL is ${JSON.stringify(from)}, which is not on the verified\n`
    + `sending domain ${VERIFIED_SENDING_DOMAIN}. Refusing rather than sending from\n`
    + "a domain that was not confirmed.");
  process.exit(2);
}

// The message: the real template, the real sample of a real booking's shape.
// The [TEST] prefix stays — every ticket this system can issue is signed with a
// development key and is not valid for entry.
const template = EMAIL_TEMPLATES["events-tickets"];
const vars = {
  eventTitle: "Leicester Jazz Nights: Opening Set",
  eventWhen: "Fri, 20 Nov 2026 19:00:00 GMT",
  venueName: "The Cookie",
  ticketCount: 2,
  ticketReferences: ["C1AE9-ADE1C", "FFA0A-37E58"],
  myTicketsUrl: "https://accqui.com/app/events/tickets",
  orderReference: "test-send-19-september-2026",
  supportEmail: "ola@accqui.com",
  environmentLabel: "[TEST] ",
};
const rendered = template.render(vars);

if (!rendered.subject.startsWith("[TEST] ")) {
  console.error("The subject lost its [TEST] prefix. Refusing to send.");
  process.exit(2);
}
if (/ACQT1/.test(rendered.html) || /ACQT1/.test(rendered.text)) {
  console.error("The message contains a ticket credential. Refusing to send.");
  process.exit(2);
}

console.log("About to send ONE message:");
console.log(`  from     ${from}`);
console.log(`  to       ${AUTHORISED_RECIPIENT}`);
console.log(`  subject  ${rendered.subject}`);
console.log(`  reply-to hello@accqui.com`);
console.log();

if (dryRun) {
  console.log("--dry-run: nothing was sent.");
  process.exit(0);
}

const { Resend } = await import("resend");
const resend = new Resend(apiKey);
const { data, error } = await resend.emails.send({
  from,
  to: AUTHORISED_RECIPIENT,
  replyTo: "hello@accqui.com",
  subject: rendered.subject,
  text: rendered.text,
  html: rendered.html,
});

if (error) {
  console.error("The provider refused it:", error.message ?? error);
  process.exit(1);
}
console.log(`Accepted. Provider message id: ${data?.id ?? "(none returned)"}`);
console.log();
console.log("Acceptance is not arrival. Check the mailbox, and check Resend's");
console.log("dashboard for the delivery event against that id.");
