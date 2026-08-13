/**
 * Evidence probe for the signed-upload-URL fix (createUploadUrl).
 * Exercises the REAL server action against live storage, proving CV uploads
 * land for BOTH auth states under the <applicantId>/ folder:
 *
 *   A. anon (signed-out)        → uploadToSignedUrl succeeds
 *   B. authenticated (signed-in)→ uploadToSignedUrl succeeds  ← was broken
 *   C. authenticated DIRECT     → upload() is REJECTED by storage RLS
 *      (proves the bug the fix addresses: folder != auth.uid())
 *
 * Clearly-marked test rows + objects, deleted at the end; residue re-checked.
 * Run: npx tsx scripts/verify-upload-both-ways.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { createUploadUrl } from "../src/app/join/apply/draft-actions";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const admin = createClient<Database>(url, serviceKey);

const BUCKET = "candidate-files";
const EMAIL = "probe-upload@accqui-internal.test";
const PW = "Probe-Upload-12345";
const FILE = new Blob([Buffer.from("%PDF-1.4 probe — safe to delete")], { type: "application/pdf" });

async function userId(email: string): Promise<string | null> {
  const { data } = await admin.rpc("get_user_id_by_email", { p_email: email });
  return (data as string | null) ?? null;
}
async function cleanup(applicantId: string | null, paths: string[]) {
  if (paths.length) await admin.storage.from(BUCKET).remove(paths);
  await admin.from("applicants").delete().eq("email", EMAIL);
  const uid = await userId(EMAIL);
  if (uid) await admin.auth.admin.deleteUser(uid);
}

async function main() {
  let failures = 0;
  const uploaded: string[] = [];
  const log = (ok: boolean, msg: string) => {
    console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${msg}`);
    if (!ok) failures++;
  };

  // Pre-clean any prior run.
  await admin.from("applicants").delete().eq("email", EMAIL);
  { const uid = await userId(EMAIL); if (uid) await admin.auth.admin.deleteUser(uid); }

  // Setup: a clearly-marked draft applicant.
  const { data: appRow } = await admin
    .from("applicants")
    .insert({ full_name: "Probe Upload — safe to delete", email: EMAIL, draft: true })
    .select("id")
    .single();
  const applicantId = appRow!.id;

  // ── A: anon upload via signed URL ───────────────────────────────────────
  console.log("\n── A · anon (signed-out) upload via signed URL ──");
  const sa = await createUploadUrl({ applicantId, kind: "cv", bucket: BUCKET, ext: "pdf" });
  log(sa.ok, `server minted a signed upload URL (${sa.ok ? "ok" : sa.error})`);
  if (sa.ok) {
    const anon = createClient<Database>(url, anonKey);
    const { error } = await anon.storage.from(BUCKET).uploadToSignedUrl(sa.path, sa.token, FILE, { contentType: "application/pdf" });
    log(!error, `anon uploadToSignedUrl landed the file${error ? " — " + error.message : ""}`);
    if (!error) uploaded.push(sa.path);
  }

  // ── B: authenticated upload via signed URL (was broken) ─────────────────
  console.log("\n── B · authenticated (signed-in) upload via signed URL ──");
  await admin.auth.admin.createUser({ email: EMAIL, password: PW, email_confirm: true });
  const authed = createClient<Database>(url, anonKey);
  const { error: signInErr } = await authed.auth.signInWithPassword({ email: EMAIL, password: PW });
  log(!signInErr, "test user signed in (now an authenticated client)");
  const sb = await createUploadUrl({ applicantId, kind: "cv", bucket: BUCKET, ext: "pdf" });
  if (sb.ok) {
    const { error } = await authed.storage.from(BUCKET).uploadToSignedUrl(sb.path, sb.token, FILE, { contentType: "application/pdf" });
    log(!error, `authenticated uploadToSignedUrl landed the file${error ? " — " + error.message : ""}`);
    if (!error) uploaded.push(sb.path);
  } else {
    log(false, "createUploadUrl failed for authenticated case");
  }

  // ── C: authenticated DIRECT upload still rejected (proves the bug) ───────
  console.log("\n── C · authenticated DIRECT upload (the old path) should be REJECTED ──");
  const directPath = `${applicantId}/cv-direct-probe.pdf`;
  const { error: directErr } = await authed.storage.from(BUCKET).upload(directPath, FILE, { contentType: "application/pdf" });
  log(!!directErr, `direct upload to <applicantId>/ is blocked by storage RLS${directErr ? "" : " — UNEXPECTEDLY SUCCEEDED"}`);
  if (!directErr) uploaded.push(directPath); // clean it up if it somehow landed

  // ── Cleanup + residue ───────────────────────────────────────────────────
  console.log("\n── cleanup + residue ──");
  await cleanup(applicantId, uploaded);
  const { data: leftObjs } = await admin.storage.from(BUCKET).list(applicantId);
  const { count: leftApps } = await admin.from("applicants").select("*", { count: "exact", head: true }).eq("email", EMAIL);
  const leftUser = await userId(EMAIL);
  log((leftObjs?.length ?? 0) === 0 && (leftApps ?? 0) === 0 && !leftUser,
      `zero residue (objects=${leftObjs?.length ?? 0}, applicants=${leftApps ?? 0}, user=${leftUser ? "present" : "none"})`);

  console.log(`\n${failures === 0 ? "🎉 ALL PASS — uploads work both ways" : `❌ ${failures} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
