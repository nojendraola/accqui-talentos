/**
 * Verifies the graceful-duplicate submit fix against the REAL submitApplication:
 *   1. First-time submit  → promotes draft to submitted (ok, draft=false).
 *   2. Duplicate submit (email already has a submitted row) → returns ok=true
 *      with NO error, leaves the duplicate as a draft, and the original
 *      submission stands (still exactly one submitted row for that email).
 * Clearly-marked rows, deleted at the end; residue re-checked.
 * Run: npx tsx scripts/verify-submit-duplicate.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
process.env.AUTO_AI_ENABLED = "false"; // skip the after()-scheduled AI block

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { submitApplication } from "../src/app/join/apply/actions";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const FIRST = "probe-submit-first@accqui-internal.test";
const DUP = "probe-submit-dup@accqui-internal.test";

async function mkDraft(email: string): Promise<string> {
  const { data } = await db
    .from("applicants")
    .insert({ full_name: "Probe — safe to delete", email, draft: true })
    .select("id")
    .single();
  await db.from("candidate_answers").upsert(
    [{ applicant_id: data!.id, question_key: "gdpr_agreed", answer: "yes", step: 6 }],
    { onConflict: "applicant_id,question_key" },
  );
  return data!.id;
}

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`); if (!ok) failures++; };

  await db.from("applicants").delete().in("email", [FIRST, DUP]);

  // ── 1. first-time submit still works ─────────────────────────────────────
  console.log("\n── 1 · first-time submit ──");
  const firstId = await mkDraft(FIRST);
  const r1 = await submitApplication(firstId);
  log(r1.ok === true, `submit ok (${r1.ok ? "ok" : "error: " + r1.error})`);
  const { data: a1 } = await db.from("applicants").select("draft").eq("id", firstId).single();
  log(a1?.draft === false, `draft promoted to submitted (draft=${a1?.draft})`);

  // ── 2. duplicate submit → graceful success, no error ─────────────────────
  console.log("\n── 2 · duplicate submit (email already submitted) ──");
  // Occupy the unique slot: an existing SUBMITTED row for DUP.
  await db.from("applicants").insert({
    full_name: "Probe Submitted — safe to delete",
    email: DUP, draft: false, status: "new", submitted_at: "2026-01-01T00:00:00.000Z",
  });
  const dupDraftId = await mkDraft(DUP);
  const r2 = await submitApplication(dupDraftId);
  log(r2.ok === true, `duplicate submit returns graceful success, NO error (${r2.ok ? "ok" : "❌ ERROR: " + r2.error})`);
  const { data: a2 } = await db.from("applicants").select("draft").eq("id", dupDraftId).single();
  log(a2?.draft === true, `duplicate draft left as draft, not promoted (draft=${a2?.draft})`);
  const { count: submittedCount } = await db
    .from("applicants").select("*", { count: "exact", head: true })
    .eq("email", DUP).eq("draft", false);
  log((submittedCount ?? 0) === 1, `still exactly ONE submitted row for the email (got ${submittedCount})`);

  // ── cleanup + residue ────────────────────────────────────────────────────
  console.log("\n── cleanup ──");
  await db.from("applicants").delete().in("email", [FIRST, DUP]);
  const { count } = await db.from("applicants").select("*", { count: "exact", head: true }).in("email", [FIRST, DUP]);
  log((count ?? 0) === 0, `zero residue (${count})`);

  console.log(`\n${failures === 0 ? "🎉 ALL PASS — submit works first-time AND never errors on a duplicate" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
