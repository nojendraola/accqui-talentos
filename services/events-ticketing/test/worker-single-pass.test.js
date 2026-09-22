// The worker's hosted shape: ONE pass, then exit.
//
// A Cloud Run service has no CPU between requests and does not run at all at
// minScale 0, so the interval loop the worker uses locally would never fire
// there — the queue would stop being a recovery mechanism without anything
// failing visibly. The hosted worker therefore runs as a Cloud Run JOB, and
// `EVENTS_WORKER_ONCE` is what makes a job execution terminate instead of
// hanging until the task timeout.
//
// This spawns the real entrypoint. A unit test of `tick()` would not catch the
// thing that actually matters: whether the PROCESS exits.
//
// Requires TEST_DATABASE_URL (a migrated database).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const worker = join(here, "..", "src", "worker.js");
const databaseUrl = process.env.TEST_DATABASE_URL;

function runWorker(env, killAfterMs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [worker], {
      env: { ...process.env, DATABASE_URL: databaseUrl, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const timer = killAfterMs
      ? setTimeout(() => child.kill("SIGKILL"), killAfterMs)
      : null;
    child.on("exit", (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({ code, signal, out });
    });
  });
}

describe("worker single pass", { skip: !databaseUrl }, () => {
  it("performs one pass and exits 0 when EVENTS_WORKER_ONCE is set", async () => {
    const { code, signal, out } = await runWorker({ EVENTS_WORKER_ONCE: "true" }, 30_000);
    assert.equal(signal, null, "it must exit on its own, not be killed");
    assert.equal(code, 0);
    assert.match(out, /single pass/);
    assert.match(out, /pass complete/);
  });

  it("is EXACT: any other value keeps the loop, so a typo cannot silently end the worker", async () => {
    // The flag is compared exactly, like every other flag in this system.
    // "TRUE", "1" and "yes" must NOT be read as true — a worker that exits
    // because of a capital letter would look like a worker that finished.
    for (const value of ["TRUE", "1", "yes", " true"]) {
      const { signal, out } = await runWorker({ EVENTS_WORKER_ONCE: value }, 3_000);
      assert.equal(signal, "SIGKILL", `EVENTS_WORKER_ONCE=${JSON.stringify(value)} must keep looping`);
      assert.doesNotMatch(out, /pass complete/);
    }
  });

  it("keeps the interval loop when the flag is absent", async () => {
    const { signal, out } = await runWorker({}, 3_000);
    assert.equal(signal, "SIGKILL", "the default must be the long-running loop");
    assert.match(out, /worker starting/);
    assert.doesNotMatch(out, /pass complete/);
  });
});
