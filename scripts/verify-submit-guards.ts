/**
 * Sprint 2.1 evidence — exercises the REAL submitApplication server action
 * against the live database to prove both server-side guards:
 *
 *   1. GDPR bypass attempt  → a draft with no gdpr_agreed answer must be
 *      REJECTED, with zero mutation (draft stays true, no consent stamp).
 *   2. draft=false / duplicate submission attempt → an already-submitted
 *      applicant must be REJECTED with zero mutation (status preserved).
 *
 * Writes exactly one probe row (clearly marked) and deletes it at the end.
 * Run: npx tsx scripts/verify-submit-guards.ts
 */
import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), ".env.local") });

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { submitApplication } from "../src/app/join/apply/actions";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const db = createClient<Database>(url, key);

const PROBE_EMAIL = "sprint21-guard-probe@accqui-internal.test";

async function main() {
  let failures = 0;

  // ── Setup: one clearly-marked probe draft, NO gdpr_agreed answer ──────
  await db.from("applicants").delete().eq("email", PROBE_EMAIL); // idempotent re-runs
  const { data: probe, error: insErr } = await db
    .from("applicants")
    .insert({
      full_name: "Sprint 2.1 Guard Probe — safe to delete",
      email: PROBE_EMAIL,
      draft: true,
    })
    .select("id")
    .single();
  if (insErr || !probe) throw insErr ?? new Error("probe insert failed");
  console.log(`probe draft created: ${probe.id}`);

  // ── Test 1: GDPR bypass attempt ───────────────────────────────────────
  const r1 = await submitApplication(probe.id);
  const { data: after1 } = await db
    .from("applicants")
    .select("draft, status, submitted_at, gdpr_consent_at")
    .eq("id", probe.id)
    .single();
  const t1Rejected = r1.ok === false && /agreement|consent/i.test(r1.error ?? "");
  const t1Unmutated =
    after1?.draft === true && !after1?.submitted_at && !after1?.gdpr_consent_at;
  console.log(`\nTEST 1 — GDPR bypass attempt`);
  console.log(`  action result : ok=${r1.ok} error="${r1.error}"`);
  console.log(`  row after     : draft=${after1?.draft} submitted_at=${after1?.submitted_at} gdpr_consent_at=${after1?.gdpr_consent_at}`);
  console.log(`  verdict       : ${t1Rejected && t1Unmutated ? "PASS — rejected, zero mutation" : "FAIL"}`);
  if (!(t1Rejected && t1Unmutated)) failures++;

  // ── Test 2: draft=false / duplicate submission attempt ────────────────
  const { data: mock } = await db
    .from("applicants")
    .select("id, email, status, draft")
    .eq("draft", false)
    .ilike("email", "%example%")
    .limit(1)
    .single();
  if (!mock) throw new Error("no submitted mock applicant found");
  const r2 = await submitApplication(mock.id);
  const { data: after2 } = await db
    .from("applicants")
    .select("status, draft")
    .eq("id", mock.id)
    .single();
  const t2Rejected = r2.ok === false && /already been submitted/i.test(r2.error ?? "");
  const t2Unmutated = after2?.status === mock.status && after2?.draft === false;
  console.log(`\nTEST 2 — draft=false / duplicate submission (mock ${mock.id}, status "${mock.status}")`);
  console.log(`  action result : ok=${r2.ok} error="${r2.error}"`);
  console.log(`  row after     : status=${after2?.status} (was ${mock.status}) draft=${after2?.draft}`);
  console.log(`  verdict       : ${t2Rejected && t2Unmutated ? "PASS — rejected, status preserved" : "FAIL"}`);
  if (!(t2Rejected && t2Unmutated)) failures++;

  // ── Cleanup ────────────────────────────────────────────────────────────
  const { error: delErr } = await db.from("applicants").delete().eq("id", probe.id);
  console.log(`\nprobe deleted: ${delErr ? `FAILED — ${delErr.message}` : "yes"}`);

  console.log(`\n${failures === 0 ? "ALL GUARD TESTS PASSED" : `${failures} TEST(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
