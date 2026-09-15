// Service bootstrap. Reads its configuration from the environment and refuses
// to start without a database URL — a service that starts and then fails every
// request is harder to diagnose than one that does not start.
import pg from "pg";
import { createHttpServer } from "./api.js";
import { resolveAuthorizer, resolveMemberAuthorizer } from "./authorization.js";
import { resolveRewardsAdapter } from "./rewards-adapter.js";
import { resolvePaymentProvider, resolveWebhookSecret } from "./stripe.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) { console.error("DATABASE_URL is required"); process.exit(1); }

const pool = new pg.Pool({ connectionString, max: Number(process.env.PG_POOL_MAX ?? 10) });
const authorizer = resolveAuthorizer(process.env);
const memberAuthorizer = resolveMemberAuthorizer(process.env);
const rewards = resolveRewardsAdapter(process.env);
const paymentProvider = resolvePaymentProvider(process.env);
const webhookSecret = resolveWebhookSecret(process.env);
const port = Number(process.env.PORT ?? 8080);

const server = createHttpServer({
  pool, authorizer, memberAuthorizer, rewards, paymentProvider, webhookSecret, env: process.env });
server.listen(port, "0.0.0.0", () => {
  // Every seam names which implementation it resolved to, so a log line is
  // enough to tell a development instance from a production one.
  console.log(JSON.stringify({
    severity: "INFO", message: "events-ticketing listening", port,
    authorizer: authorizer.kind, memberAuthorizer: memberAuthorizer.kind, rewards: rewards.kind,
    // "none" is the honest answer when no provider key is present: the service
    // refuses to take payments rather than pretending to.
    payments: paymentProvider ? paymentProvider.kind : "none",
    webhookVerification: webhookSecret ? "configured" : "NOT CONFIGURED",
  }));
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(async () => { await pool.end(); process.exit(0); }));
}
