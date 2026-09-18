// Service bootstrap. Reads its configuration from the environment and refuses
// to start without a database URL — a service that starts and then fails every
// request is harder to diagnose than one that does not start.
import pg from "pg";
import { createHttpServer } from "./api.js";
import { resolveAuthorizer, resolveEventStaffAuthorizer, resolveMemberAuthorizer } from "./authorization.js";
import { resolveScanningTiming } from "./scanning.js";
import { resolveRewardsAdapter } from "./rewards-adapter.js";
import { resolvePaymentProvider, resolveWebhookSecret } from "./stripe.js";
import { resolveTicketSigner } from "./ticket-credentials.js";
import { resolveTicketMailer } from "./ticket-mail.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) { console.error("DATABASE_URL is required"); process.exit(1); }

const pool = new pg.Pool({ connectionString, max: Number(process.env.PG_POOL_MAX ?? 10) });
const rewards = resolveRewardsAdapter(process.env);
// Staff are identified at the SAME boundary as customers: Rewards resolves the
// signed-in person's own session to a durable member reference. Whether that
// person may administer anything is a separate question, answered on every
// request from ticketing.administration_grants.
const authorizer = resolveAuthorizer(process.env, { rewards });
// The member authorizer asks Rewards who the customer is, so it needs the same
// Rewards seam the order code holds. One identity authority, one member
// registry, one answer.
const memberAuthorizer = resolveMemberAuthorizer(process.env, { rewards });
const paymentProvider = resolvePaymentProvider(process.env);
const webhookSecret = resolveWebhookSecret(process.env);
const ticketSigner = resolveTicketSigner(process.env);
const ticketMailer = resolveTicketMailer(process.env);
// Door staff are identified at the SAME boundary as customers and
// administrators: Rewards resolves the signed-in person's own session. Which
// events they may work is still a per-event grant, checked on every request.
const eventStaffAuthorizer = resolveEventStaffAuthorizer(process.env, { rewards });
const scanningTiming = resolveScanningTiming(process.env);
const port = Number(process.env.PORT ?? 8080);
// Cloud Run needs 0.0.0.0 (the default). Local development should set
// HOST=127.0.0.1 so the development staff and device APIs are not reachable
// from other machines on the network.
const host = process.env.HOST?.trim() || "0.0.0.0";

const server = createHttpServer({
  pool, authorizer, memberAuthorizer, rewards, paymentProvider, webhookSecret,
  ticketSigner, ticketMailer, eventStaffAuthorizer, scanningTiming, env: process.env });
server.listen(port, host, () => {
  // Every seam names which implementation it resolved to, so a log line is
  // enough to tell a development instance from a production one.
  console.log(JSON.stringify({
    severity: "INFO", message: "events-ticketing listening", host, port,
    authorizer: authorizer.kind, memberAuthorizer: memberAuthorizer.kind, rewards: rewards.kind,
    // "none" is the honest answer when no provider key is present: the service
    // refuses to take payments rather than pretending to.
    payments: paymentProvider ? paymentProvider.kind : "none",
    webhookVerification: webhookSecret ? "configured" : "NOT CONFIGURED",
    // "development" means TEST tickets under a development key; "none" means a
    // paid order stays awaiting issuance. Mail is capture-only or none.
    tickets: ticketSigner ? `${ticketSigner.kind} (${ticketSigner.trustDomain}, ${ticketSigner.keyId})` : "none",
    ticketMail: ticketMailer ? ticketMailer.kind : "none",
    eventStaffAuthorizer: eventStaffAuthorizer.kind,
    // "none" in production: offline scanning timing policies are not approved.
    scanningTiming: scanningTiming ? scanningTiming : "none",
  }));
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(async () => { await pool.end(); process.exit(0); }));
}
