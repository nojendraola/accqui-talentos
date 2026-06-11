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
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// Minimal .env.local loader — dotenv isn't a dependency of this repo.
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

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
  // Rule: probe row ONLY. Flip the probe to a submitted state ourselves,
  // then prove submitApplication refuses to touch it again.
  const submittedAt = new Date().toISOString();
  const { error: flipErr } = await db
    .from("applicants")
    .update({ draft: false, status: "new", submitted_at: submittedAt })
    .eq("id", probe.id);
  if (flipErr) throw flipErr;
  const r2 = await submitApplication(probe.id);
  const { data: after2 } = await db
    .from("applicants")
    .select("status, draft, submitted_at, gdpr_consent_at")
    .eq("id", probe.id)
    .single();
  const t2Rejected = r2.ok === false && /already been submitted/i.test(r2.error ?? "");
  // Compare instants, not strings — Postgres timestamptz round-trips in a
  // different ISO flavour than JS produced.
  const submittedAtPreserved =
    !!after2?.submitted_at &&
    new Date(after2.submitted_at).getTime() === new Date(submittedAt).getTime();
  const t2Unmutated =
    after2?.status === "new" &&
    after2?.draft === false &&
    submittedAtPreserved &&
    !after2?.gdpr_consent_at;
  console.log(`\nTEST 2 — draft=false / duplicate submission (probe flipped to submitted)`);
  console.log(`  action result : ok=${r2.ok} error="${r2.error}"`);
  console.log(`  row after     : status=${after2?.status} draft=${after2?.draft} submitted_at preserved=${submittedAtPreserved} gdpr_consent_at=${after2?.gdpr_consent_at}`);
  console.log(`  verdict       : ${t2Rejected && t2Unmutated ? "PASS — rejected, zero mutation" : "FAIL"}`);
  if (!(t2Rejected && t2Unmutated)) failures++;

  // ── Test 3 (Sprint 8A): concurrent double-submit race ─────────────────
  // Reset the probe to a CONSENTED draft (gdpr_agreed answer present), then
  // fire two submits simultaneously. The compare-and-set on draft=true must
  // let exactly one through; the loser gets the honest already-submitted
  // message and no duplicate side-effects exist.
  await db
    .from("applicants")
    .update({ draft: true, status: "new", submitted_at: null })
    .eq("id", probe.id);
  await db.from("candidate_answers").insert({
    applicant_id: probe.id,
    question_key: "gdpr_agreed",
    answer: "yes",
    step: 6,
  });
  const [ra, rb] = await Promise.all([
    submitApplication(probe.id),
    submitApplication(probe.id),
  ]);
  const successes = [ra, rb].filter((r) => r.ok).length;
  const loserHonest = [ra, rb].some(
    (r) => !r.ok && /already been submitted/i.test(r.error ?? ""),
  );
  const { count: auditCount } = await db
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("entity_id", probe.id)
    .eq("action", "applicant.submitted");
  const t3 = successes === 1 && loserHonest && (auditCount ?? 0) <= 1;
  console.log(`\nTEST 3 — concurrent double-submit (Promise.all)`);
  console.log(`  results       : a.ok=${ra.ok} b.ok=${rb.ok} → successes=${successes}`);
  console.log(`  loser message : honest=${loserHonest}`);
  console.log(`  audit rows    : ${auditCount ?? "?"} applicant.submitted`);
  console.log(`  verdict       : ${t3 ? "PASS — exactly one promotion, no duplicate side-effects" : "FAIL"}`);
  if (!t3) failures++;

  // ── Cleanup ────────────────────────────────────────────────────────────
  await db.from("candidate_answers").delete().eq("applicant_id", probe.id);
  await db.from("research_responses").delete().eq("applicant_id", probe.id);
  await db.from("audit_logs").delete().eq("entity_id", probe.id);
  const { error: delErr } = await db.from("applicants").delete().eq("id", probe.id);
  console.log(`\nprobe deleted: ${delErr ? `FAILED — ${delErr.message}` : "yes"}`);

  console.log(`\n${failures === 0 ? "ALL GUARD TESTS PASSED" : `${failures} TEST(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
