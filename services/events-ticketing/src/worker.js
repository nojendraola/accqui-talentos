// The recovery worker.
//
// ── WHY THIS EXISTS AS A SEPARATE PROCESS ───────────────────────────────────
// Until now the outbox was only drained by a staff HTTP call. That is fine for
// a test and wrong for a system: the work it carries is precisely the work that
// happens when nobody is watching — a points hold whose response was lost, a
// settlement whose Rewards call failed, an order that must be reconciled
// against the ledger before its seat can go back. A queue nobody drains is a
// queue that silently stops being a recovery mechanism.
//
// It is deliberately NOT part of the API process. The API answers requests; if
// the two shared a process, a slow reconciliation would be sharing a CPU with a
// customer waiting for a page, and scaling the API out would multiply the
// drainers by accident. They are separate because they have different jobs and
// different failure modes.
//
// ── WHAT MAKES RUNNING SEVERAL SAFE ─────────────────────────────────────────
// Two things, and the first one alone is not enough. `for update skip locked`
// stops two drainers selecting the same row in the same instant — but that lock
// dies with the selecting transaction, which commits before any work runs, so
// a millisecond later a second worker would take an item the first is still
// performing. `drainOutbox` therefore also LEASES what it claims by pushing
// `next_attempt_at` forward (EVENTS_OUTBOX_LEASE_SECONDS, default 60). A worker
// killed mid-item strands nothing: the lease expires and the next drain picks
// the item up.
//
// Every action is idempotent on top of that. Running none is the dangerous
// configuration, not running two.
//
// ── WHAT IT WILL NOT DO ─────────────────────────────────────────────────────
// It never releases inventory on its own judgement. Abandoning a settlement
// releases nothing, because money moved. Abandoning a points-hold completion
// releases nothing either: it hands over to reconciliation, which asks Rewards
// what it actually holds and returns the seat only once that answer is known.
// An item that exhausts reconciliation stops and waits for a person.
//
// ── CONFIGURATION ───────────────────────────────────────────────────────────
// It reads `process.env` and NOTHING ELSE. There is no dotenv here and no
// `.env.local`: this is not a Next.js process, and a variable set in the
// website's env file is invisible to it. Export them in the shell that starts
// it.
//
//   DATABASE_URL                     required
//   EVENTS_WORKER_INTERVAL_MS        default 5000, minimum 500
//   EVENTS_WORKER_BATCH              default 20, 1..100
//   EVENTS_WORKER_DRAIN_PASSES       default 8, 1..20
//   EVENTS_OUTBOX_LEASE_SECONDS      default 60, capped at 600
//   plus whatever the Rewards and payment seams need — the same variables the
//   API process uses, because it performs the same operations.

import pg from "pg";
import { OrdersRepository } from "./orders.js";
import { PaymentsRepository } from "./payments.js";
import { resolveRewardsAdapter } from "./rewards-adapter.js";
import { resolvePaymentProvider, resolveWebhookSecret } from "./stripe.js";
import { resolveTicketSigner } from "./ticket-credentials.js";
import { resolveTicketMailer } from "./ticket-mail.js";
import { TicketsRepository } from "./tickets.js";
import { ScanningRepository, resolveScanningTiming } from "./scanning.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const intervalMs = Math.max(Number(process.env.EVENTS_WORKER_INTERVAL_MS ?? 5000), 500);
const batch = Math.min(Math.max(Number(process.env.EVENTS_WORKER_BATCH ?? 20), 1), 100);
const drainPasses = Math.min(Math.max(Number(process.env.EVENTS_WORKER_DRAIN_PASSES ?? 8), 1), 20);

const pool = new pg.Pool({ connectionString, max: Number(process.env.PG_POOL_MAX ?? 5) });
const rewards = resolveRewardsAdapter(process.env);
const provider = resolvePaymentProvider(process.env);
const orders = new OrdersRepository(pool, rewards, process.env);
const ticketSigner = resolveTicketSigner(process.env);
const ticketMailer = resolveTicketMailer(process.env);
const tickets = new TicketsRepository(pool, {
  signer: ticketSigner, rewards, mailer: ticketMailer, env: process.env });
const payments = new PaymentsRepository(pool, {
  provider, webhookSecret: resolveWebhookSecret(process.env), orders, rewards, tickets, env: process.env });
// Checkout-deadline reconciliation for offline scanning. DEVELOPMENT timing
// only; null (and therefore inert) in production, where the values are not
// approved. It asks the provider about open payments and releases nothing.
const scanningTiming = resolveScanningTiming(process.env);
// The worker may not write payment records: at the deadline it only inspects
// the provider and reports what it found.
const scanning = new ScanningRepository(pool, { signer: ticketSigner, payments, timing: scanningTiming, recordPayments: false });

const log = (fields) => console.log(JSON.stringify({ severity: "INFO", ...fields }));

// Every seam names which implementation it resolved to, so one log line tells a
// development worker from a production one.
log({
  message: "events-ticketing worker starting", intervalMs, batch, drainPasses,
  rewards: rewards.kind, payments: provider ? provider.kind : "none",
  tickets: ticketSigner ? `${ticketSigner.kind} (${ticketSigner.trustDomain}, ${ticketSigner.keyId})` : "none",
  ticketMail: ticketMailer ? ticketMailer.kind : "none",
  scanningTiming: scanningTiming ? scanningTiming : "none",
});

let running = true;
let inFlight = false;

async function tick() {
  // Never overlap with itself. A drain that takes longer than the interval
  // should slow down, not pile up — `skip locked` would make a second pass safe
  // but it would also spend connections racing the first one.
  if (inFlight || !running) return;
  inFlight = true;
  try {
    // One payment creates a short durable chain: settle → issue → deliver.
    // Drain bounded consecutive passes so a single Cloud Run job can complete
    // that chain instead of making the buyer wait for three scheduler ticks.
    for (let pass = 0; pass < drainPasses; pass += 1) {
      const processed = await payments.drainOutbox({ limit: batch });
      for (const item of processed) {
        log({
          message: "outbox item processed", outboxId: item.id, kind: item.kind,
          outcome: item.outcome, ...(item.error ? { error: item.error } : {}),
        });
      }
      if (processed.length === 0) break;
    }
    for (const pass of await scanning.reconcileDueCheckouts()) {
      log({ message: "checkout deadline checked with the payment provider", ...pass, results: undefined });
    }
    // The attention queue is otherwise silent: somebody had to open it. Every
    // pass that finds it non-empty writes ONE line an alert can match on
    // (message "events attention required", severity ERROR). Counts only.
    const attention = await payments.attentionCounts();
    if (attention.total > 0) {
      console.error(JSON.stringify({ severity: "ERROR", message: "events attention required", ...attention,
        action: "Open staff administration: GET /v1/staff/orders/attention lists each item and its recovery." }));
    }
  } catch (error) {
    // A failure HERE is the worker failing, not an item failing — an item's own
    // failure is recorded against it and retried. This is a database outage or
    // a bug, and it must not stop the loop.
    console.error(JSON.stringify({
      severity: "ERROR", message: "outbox drain failed", error: String(error?.message ?? error) }));
  } finally {
    inFlight = false;
  }
}

// ── ONE PASS, OR A LOOP ─────────────────────────────────────────────────────
// `setInterval` assumes a process that stays awake. A Cloud Run SERVICE does
// not: it has no CPU outside a request, and at minScale 0 it is not running at
// all — so the loop below would never fire and the queue would silently stop
// being a recovery mechanism, which is the exact failure this file's header
// warns about. The same trap is already recorded against the media processor:
// background work needs CPU always allocated, or it is frozen.
//
// So the hosted worker runs as a Cloud Run JOB. `EVENTS_WORKER_ONCE` makes it
// perform ONE bounded drain cycle and exit, which is what a job execution and its scheduler
// expect. Nothing else changes — same `tick()`, same lease, same idempotency.
// A pass that ends early strands nothing, because a claim is held by
// `next_attempt_at` in the database, not by this process being alive.
//
// Unset (the default) it keeps the interval loop, which is what local use and
// the existing tests expect.
if (process.env.EVENTS_WORKER_ONCE === "true") {
  log({ message: "events-ticketing worker: single pass" });
  try {
    await tick();
  } finally {
    await pool.end().catch(() => {});
  }
  log({ message: "events-ticketing worker: pass complete" });
  process.exit(0);
}

const timer = setInterval(tick, intervalMs);
void tick();

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    running = false;
    clearInterval(timer);
    // Let an in-flight drain finish. Killing it mid-item is safe — every action
    // is idempotent and the item stays claimable — but finishing is tidier.
    const waited = setInterval(async () => {
      if (inFlight) return;
      clearInterval(waited);
      await pool.end().catch(() => {});
      log({ message: "events-ticketing worker stopped" });
      process.exit(0);
    }, 100);
  });
}
