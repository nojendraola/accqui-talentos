/**
 * Does the REAL submitApplication succeed for a complete, consented draft?
 * Isolates the server submit path from the client form. Creates a clearly
 * marked draft + the gdpr_agreed=yes consent, calls submitApplication, checks
 * the row promoted to draft=false, then deletes it. Self-cleaning.
 * Run: npx tsx scripts/verify-submit-path.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
// Skip the after()-scheduled auto-AI block — it isn't meaningful outside a
// Next request scope and isn't what we're testing here.
process.env.AUTO_AI_ENABLED = "false";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { submitApplication } from "../src/app/join/apply/actions";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const EMAIL = "probe-submit-path@accqui-internal.test";

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`); if (!ok) failures++; };

  await db.from("applicants").delete().eq("email", EMAIL);
  const { data: app } = await db
    .from("applicants")
    .insert({ full_name: "Probe Submit — safe to delete", email: EMAIL, draft: true })
    .select("id")
    .single();
  const id = app!.id;

  // Minimum the server backstop requires: explicit GDPR consent.
  await db.from("candidate_answers").upsert(
    [
      { applicant_id: id, question_key: "gdpr_agreed", answer: "yes", step: 6 },
      { applicant_id: id, question_key: "consent_research", answer: "yes", step: 6 },
    ],
    { onConflict: "applicant_id,question_key" },
  );

  const res = await submitApplication(id);
  log(res.ok, `submitApplication returned ok${res.ok ? "" : " — error: " + res.error}`);

  const { data: after } = await db.from("applicants").select("draft, status, submitted_at").eq("id", id).single();
  log(after?.draft === false && after?.status === "new" && !!after?.submitted_at,
      `row promoted to submitted (draft=${after?.draft}, status=${after?.status})`);

  await db.from("applicants").delete().eq("email", EMAIL);
  const { count } = await db.from("applicants").select("*", { count: "exact", head: true }).eq("email", EMAIL);
  log((count ?? 0) === 0, `cleanup: zero residue (${count ?? 0})`);

  console.log(`\n${failures === 0 ? "🎉 server submit path WORKS" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
