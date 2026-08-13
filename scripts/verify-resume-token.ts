/**
 * Proves the resume-token cycle against the live resume_tokens table:
 *   1. mint    → createResumeUrl returns a /join/apply/resume?token=… URL
 *   2. storage → the DB row stores the HASH, never the plaintext token
 *   3. redeem  → a valid token resolves to the right applicant id
 *   4. invalid → a garbage token returns null
 *   5. guard   → once the draft is submitted (draft=false), the token won't redeem
 * Clearly-marked test rows, deleted at the end (resume_tokens cascades).
 * Run: npx tsx scripts/verify-resume-token.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import type { Database } from "../src/lib/supabase/types";
import { createResumeUrl, redeemResumeToken } from "../src/lib/auth/resumeToken";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const EMAIL = "probe-resume-token@accqui-internal.test";

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`); if (!ok) failures++; };

  await db.from("applicants").delete().eq("email", EMAIL);
  const { data: app } = await db
    .from("applicants")
    .insert({ full_name: "Probe Resume — safe to delete", email: EMAIL, draft: true })
    .select("id")
    .single();
  const id = app!.id;

  // 1. mint
  const url = await createResumeUrl(id);
  const token = url?.split("token=")[1] ?? "";
  log(!!url && url.includes("/join/apply/resume?token=") && token.length > 20, `minted a resume URL (${url ? "ok" : "null"})`);

  // 2. storage is hash-only
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data: rows } = await db.from("resume_tokens").select("token_hash").eq("applicant_id", id);
  const stored = rows?.[0]?.token_hash ?? "";
  log(stored === tokenHash && stored !== token, "DB stores the token HASH, not the plaintext");

  // 3. valid redeem
  const redeemed = await redeemResumeToken(token);
  log(redeemed === id, `valid token resolves to the right applicant (${redeemed === id ? "match" : "mismatch"})`);

  // 4. invalid token
  const bad = await redeemResumeToken("not-a-real-token-zzzzzzzzzzzzzzzzzzzz");
  log(bad === null, "garbage token is rejected (null)");

  // 5. submitted-draft guard
  await db.from("applicants").update({ draft: false }).eq("id", id);
  const afterSubmit = await redeemResumeToken(token);
  log(afterSubmit === null, "token no longer redeems once the draft is submitted");

  // cleanup (resume_tokens cascades on applicant delete)
  await db.from("applicants").delete().eq("email", EMAIL);
  const { count: appsLeft } = await db.from("applicants").select("*", { count: "exact", head: true }).eq("email", EMAIL);
  const { count: tokLeft } = await db.from("resume_tokens").select("*", { count: "exact", head: true }).eq("token_hash", tokenHash);
  log((appsLeft ?? 0) === 0 && (tokLeft ?? 0) === 0, `zero residue (applicants=${appsLeft}, tokens=${tokLeft})`);

  console.log(`\n${failures === 0 ? "🎉 ALL PASS — resume tokens mint, redeem, and guard correctly" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
