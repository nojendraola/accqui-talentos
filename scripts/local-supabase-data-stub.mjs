// A LOCAL stand-in for the two Supabase tables the email path touches.
//
// WHY THIS EXISTS. This repository has no local Supabase convention to reuse:
// there is no supabase/config.toml, the CLI is not installed, the Docker daemon
// is not running, and vitest.integration.config.ts documents its prerequisite
// as a LIVE project with a service-role key. Migrations are applied by hand
// (AGENTS.md). So "run the email log and suppression list locally" had no
// existing answer.
//
// Rather than point the application at the production project — a hosted write
// nobody authorised — this follows the convention this work already
// established for Supabase Auth: a stub that answers the few endpoints the real
// client actually calls, backed by a real local PostgreSQL database holding the
// REAL table definitions from migrations 0017 and 0021.
//
// WHAT IS REAL: the application code (`supabaseAdmin()`, @supabase/supabase-js,
// a real HTTP round trip), the SQL schema, the constraints, and the rows.
// WHAT IS NOT: this is not PostgREST, and it enforces no RLS. Both tables are
// service-role-only with RLS on and (for email_sends) zero policies, and the
// service-role client bypasses RLS by design — so no policy is being skipped
// here that would otherwise apply. It supports exactly the queries the email
// code issues and rejects anything else loudly, so it cannot quietly diverge.

import http from "node:http";
import pgLib from "pg";

const { Pool } = pgLib;
const pool = new Pool({ host: "127.0.0.1", port: 55433, database: "accqui_email_local" });
const PORT = Number(process.env.STUB_PORT ?? 8340);

/** The only two tables this stub knows, mapped to their local counterparts. */
const TABLES = {
  email_sends: "public_email_sends",
  email_suppressions: "public_email_suppressions",
  // The admin-editable copy layer. Backed too, so the send path renders the
  // way production would rather than silently falling back to code defaults
  // on a failed read.
  email_template_overrides: "public_email_template_overrides",
};

/** Fail LOUDLY on anything unrecognised: a silent 200 would make the stub a
 *  way for a bug to pass unnoticed. */
function unsupported(res, what) {
  console.error(`[stub] UNSUPPORTED: ${what}`);
  res.writeHead(400, { "content-type": "application/json" });
  res.end(JSON.stringify({ message: `stub does not support: ${what}` }));
}

function body(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : null); } catch { resolve(null); }
    });
  });
}

let unavailable = process.env.STUB_UNAVAILABLE === "true";

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const match = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);

  // A test toggles the outage rather than restarting the process, so the
  // toggle is part of the stub rather than a second kind of setup.
  if (url.pathname === "/__control/unavailable") {
    const wanted = await body(req);
    unavailable = wanted?.on === true;
    console.log(`[stub] outage simulation -> ${unavailable}`);
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ unavailable }));
  }

  // An outage is simulated by refusing every REST call, which is what a
  // genuinely unreachable database looks like from the client's side.
  if (unavailable) {
    console.log(`[stub] refusing ${req.method} ${url.pathname} (simulated outage)`);
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "simulated suppression-store outage" }));
    return;
  }

  if (!match || !TABLES[match[1]]) return unsupported(res, `${req.method} ${url.pathname}`);
  const table = TABLES[match[1]];

  try {
    if (req.method === "GET") {
      // Only the equality filter the email code uses.
      const eq = [...url.searchParams.entries()].filter(([k]) => k !== "select");
      if (eq.length !== 1 || !eq[0][1].startsWith("eq.")) {
        return unsupported(res, `GET filter ${url.search}`);
      }
      const [column, raw] = eq[0];
      const { rows } = await pool.query(
        `select * from ${table} where ${column} = $1`, [raw.slice(3)]);
      console.log(`[stub] GET ${match[1]} ${column}=${raw.slice(3)} -> ${rows.length} row(s)`);

      // `.maybeSingle()` asks for a bare object and tolerates an empty result.
      const accept = req.headers.accept ?? "";
      if (accept.includes("vnd.pgrst.object")) {
        if (rows.length === 0) {
          res.writeHead(406, { "content-type": "application/json" });
          return res.end(JSON.stringify({
            code: "PGRST116", details: "The result contains 0 rows",
            message: "JSON object requested, multiple (or no) rows returned",
          }));
        }
        res.writeHead(200, { "content-type": "application/vnd.pgrst.object+json" });
        return res.end(JSON.stringify(rows[0]));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(rows));
    }

    if (req.method === "POST") {
      const payload = await body(req);
      const records = Array.isArray(payload) ? payload : [payload];
      const ignoreDuplicates = String(req.headers.prefer ?? "").includes("ignore-duplicates");
      for (const record of records) {
        const cols = Object.keys(record);
        const conflict = ignoreDuplicates ? "on conflict do nothing" : "";
        await pool.query(
          `insert into ${table} (${cols.join(",")}) values (${
            cols.map((_, i) => `$${i + 1}`).join(",")}) ${conflict}`,
          cols.map((c) => record[c]));
      }
      console.log(`[stub] POST ${match[1]} -> ${records.length} row(s) written`);
      res.writeHead(201, { "content-type": "application/json" });
      return res.end("[]");
    }

    return unsupported(res, `${req.method} ${url.pathname}`);
  } catch (err) {
    // A constraint violation is a REAL answer and must reach the client as one.
    console.error(`[stub] query failed: ${err.message}`);
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: err.message }));
  }
});

server.listen(PORT, "127.0.0.1", () =>
  console.log(`[stub] local Supabase data stub on http://127.0.0.1:${PORT} -> accqui_email_local`));
