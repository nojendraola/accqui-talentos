/**
 * Controlled DEV dispatcher for ONE AI run. Not the production scheduler.
 *
 * ── WHY THIS IS DELIBERATELY AWKWARD TO USE ────────────────────────────────
 * It takes exactly one run id, refuses to scan for work, and refuses to run
 * without an explicit opt-in flag. A convenient bulk dispatcher is precisely
 * the thing that turns one mistake into a fan-out of paid model calls, and the
 * production identity story (Netlify -> private Cloud Run) is still unresolved,
 * so nothing here should look like it is ready to be scheduled.
 *
 * Auth is a Google-signed identity token from the developer's own gcloud login.
 * No service-account key, and the worker stays private.
 *
 *   npx tsx scripts/ai-dev-dispatch.ts --confirm <runId>
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const WORKER_URL =
  process.env.PROPERTY_AI_WORKER_URL ??
  "https://accqui-property-ai-471321927400.europe-west2.run.app";

function loadEnvLocal(): void {
  const raw = readFileSync(join(process.cwd(), ".env.local"), "utf8");
  for (const line of raw.split("\n")) {
    if (!line.includes("=") || line.trim().startsWith("#")) continue;
    const k = line.slice(0, line.indexOf("=")).trim();
    const v = line.slice(line.indexOf("=") + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

export function identityToken(): string {
  return execFileSync("/opt/homebrew/bin/gcloud", ["auth", "print-identity-token"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/** Send a prepared worker request. Returns the HTTP status only. */
export async function invokeWorker(request: unknown): Promise<{ status: number; body: string }> {
  const res = await fetch(`${WORKER_URL}/process`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${identityToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(60_000),
  });
  return { status: res.status, body: (await res.text()).slice(0, 300) };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.includes("--confirm")) {
    console.error("refusing: pass --confirm and exactly one run id");
    process.exit(2);
  }
  const runIds = args.filter((a) => !a.startsWith("--"));
  if (runIds.length !== 1) {
    console.error(`refusing: expected exactly 1 run id, got ${runIds.length}`);
    process.exit(2);
  }

  loadEnvLocal();
  if (process.env.PROPERTY_AI_ENABLED === "true" && !process.env.PROPERTY_AI_DEV_OVERRIDE) {
    console.error("refusing: renter AI flags look enabled — this tool is DEV only");
    process.exit(2);
  }

  const { claimAiRunForDispatch } = await import("../src/lib/property/ai-remote");
  const claim = await claimAiRunForDispatch(runIds[0]);
  if (!claim.ok) {
    console.error(`claim refused: ${claim.code}`);
    process.exit(1);
  }

  // Never print the token or the signed reads.
  console.log(
    `dispatching run=${claim.request.runId} media=${claim.request.media.length} ` +
    `refs=${claim.request.media.map((m) => m.ref).join(",")} model=${claim.request.model}`,
  );
  const res = await invokeWorker(claim.request);
  console.log(`worker responded HTTP ${res.status}`);
}

if (process.argv[1]?.endsWith("ai-dev-dispatch.ts")) {
  void main();
}
