/**
 * Proves the bulk follow-up now QUEUES (no synchronous send → no timeout):
 * mirrors what sendBulkFollowUpEmails does — mint a resume token + enqueueBatch
 * with the application-follow-up template — and confirms a well-formed
 * email_outbox row the dispatcher will send. Far-future schedule + immediate
 * delete, so no real email is ever sent. Self-cleaning.
 * Run: npx tsx scripts/verify-followup-queue.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { createResumeUrl } from "../src/lib/auth/resumeToken";
import { enqueueBatch } from "../src/lib/email/outbox";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const EMAIL = "probe-followup-queue@accqui-internal.test";

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`); if (!ok) failures++; };

  await db.from("applicants").delete().eq("email", EMAIL);
  const { data: app } = await db
    .from("applicants")
    .insert({ full_name: "Probe Queue — safe to delete", email: EMAIL, draft: true })
    .select("id").single();
  const id = app!.id;

  // What the bulk action does per recipient: mint a token, then queue.
  const resumeUrl = await createResumeUrl(id);
  log(!!resumeUrl && resumeUrl.includes("/join/apply/resume?token="), "minted a resume URL for the queued recipient");

  // Far-future schedule so the dispatcher never sends it before we delete.
  const { batchId, count } = await enqueueBatch({
    templateKey: "application-follow-up",
    recipients: [{ to: EMAIL, vars: { firstName: "Probe", resumeUrl: resumeUrl ?? "" }, entityType: "applicant", entityId: id }],
    createdBy: null,
    delayMinutes: 1440,
  });
  log(count === 1, `enqueued 1 row in batch (count=${count})`);

  const { data: row } = await db
    .from("email_outbox")
    .select("status, template_key, to_email, entity_id, vars")
    .eq("batch_id", batchId)
    .maybeSingle();
  const vars = (row?.vars ?? {}) as { resumeUrl?: string; firstName?: string };
  log(
    row?.status === "queued" &&
    row?.template_key === "application-follow-up" &&
    row?.to_email === EMAIL &&
    row?.entity_id === id &&
    !!vars.resumeUrl?.includes("/join/apply/resume?token="),
    `outbox row well-formed (status=${row?.status}, template=${row?.template_key}, entity matches, resume link in vars)`,
  );

  // Cleanup — delete the queued row (never dispatched) + the test applicant.
  await db.from("email_outbox").delete().eq("batch_id", batchId);
  await db.from("applicants").delete().eq("email", EMAIL);
  const { count: outLeft } = await db.from("email_outbox").select("*", { count: "exact", head: true }).eq("batch_id", batchId);
  const { count: appLeft } = await db.from("applicants").select("*", { count: "exact", head: true }).eq("email", EMAIL);
  log((outLeft ?? 0) === 0 && (appLeft ?? 0) === 0, `zero residue (outbox=${outLeft}, applicants=${appLeft})`);

  console.log(`\n${failures === 0 ? "🎉 ALL PASS — bulk follow-up queues correctly (no synchronous send to time out)" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
