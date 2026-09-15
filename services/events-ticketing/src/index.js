// Service bootstrap. Reads its configuration from the environment and refuses
// to start without a database URL — a service that starts and then fails every
// request is harder to diagnose than one that does not start.
import pg from "pg";
import { createHttpServer } from "./api.js";
import { resolveAuthorizer } from "./authorization.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) { console.error("DATABASE_URL is required"); process.exit(1); }

const pool = new pg.Pool({ connectionString, max: Number(process.env.PG_POOL_MAX ?? 10) });
const authorizer = resolveAuthorizer(process.env);
const port = Number(process.env.PORT ?? 8080);

const server = createHttpServer({ pool, authorizer });
server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ severity: "INFO", message: "events-ticketing listening", port, authorizer: authorizer.kind }));
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(async () => { await pool.end(); process.exit(0); }));
}
