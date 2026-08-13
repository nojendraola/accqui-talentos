/**
 * Fix A verification: does saveDraft dedup applicant rows by email?
 *   1. fresh email            -> creates ONE new draft
 *   2. same email, no id      -> RESUMES the same row (no second row)
 *   3. after submit, same email -> BLOCKED with code "already_applied" (no new row)
 * Exercises the REAL saveDraft + submitApplication. Self-cleaning.
 * Run: npx tsx scripts/verify-draft-dedup.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
process.env.AUTO_AI_ENABLED = "false";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { saveDraft } from "../src/app/join/apply/draft-actions";
import { submitApplication } from "../src/app/join/apply/actions";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const EMAIL = "probe-dedup@accqui-internal.test";
const BASICS = { full_name: "Probe Dedup — safe to delete", email: EMAIL };

async function rowCount(): Promise<number> {
  const { count } = await db.from("applicants").select("*", { count: "exact", head: true }).eq("email", EMAIL);
  return count ?? 0;
}

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`); if (!ok) failures++; };

  await db.from("applicants").delete().eq("email", EMAIL);

  // 1 · fresh insert
  const r1 = await saveDraft(null, BASICS);
  log(r1.ok, `fresh email creates a draft${r1.ok ? "" : " — " + r1.error}`);
  const id1 = r1.ok ? r1.id : "";
  log((await rowCount()) === 1, `exactly ONE row after first save`);

  // 2 · resume (same email, no applicantId) -> same id, still one row
  const r2 = await saveDraft(null, BASICS);
  log(r2.ok && r2.id === id1, `second save RESUMES the same row (same id, not a new one)`);
  log((await rowCount()) === 1, `still exactly ONE row after resume (no duplicate)`);

  // 3 · submit, then a fresh start with the same email must be BLOCKED
  await db.from("candidate_answers").upsert(
    [{ applicant_id: id1, question_key: "gdpr_agreed", answer: "yes", step: 6 }],
    { onConflict: "applicant_id,question_key" },
  );
  const sub = await submitApplication(id1);
  log(sub.ok, `submitApplication promotes the draft${sub.ok ? "" : " — " + sub.error}`);

  const r3 = await saveDraft(null, BASICS);
  log(!r3.ok && "code" in r3 && r3.code === "already_applied",
      `after submit, a new start is BLOCKED with code "already_applied"`);
  log((await rowCount()) === 1, `still exactly ONE row after the blocked attempt (no duplicate draft)`);

  // cleanup
  await db.from("applicants").delete().eq("email", EMAIL);
  log((await rowCount()) === 0, `cleanup: zero residue`);

  console.log(`\n${failures === 0 ? "🎉 dedup (Fix A) WORKS" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
