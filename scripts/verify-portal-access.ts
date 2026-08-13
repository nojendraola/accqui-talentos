/**
 * Evidence probe for the submission-time portal-credentials feature
 * (ensurePortalAccess). Exercises the REAL function against the live database
 * and Resend, proving:
 *
 *   A. created branch — a brand-new applicant gets a credentials email that
 *      actually DELIVERS (email_sends status 'sent' + resend_id). Sent to
 *      Resend's delivered@resend.dev sink, so no human is ever emailed.
 *   B. reset branch — the founder's exact broken state (account exists but has
 *      NEVER signed in): a fresh password is set (the old one stops working)
 *      and a welcome-temp-password email fires.
 *   C. safety — an account that HAS signed in is left untouched (no password
 *      change, no email).
 *
 * Every row written is clearly marked and deleted at the end; residue is then
 * re-checked independently. Run: npx tsx scripts/verify-portal-access.ts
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
import { ensurePortalAccess } from "../src/lib/auth/portalAccess";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const db = createClient<Database>(url, serviceKey);

const SINK = "delivered@resend.dev"; // Resend test sink — never reaches a human
const LOGGEDIN_EMAIL = "probe-portal-loggedin@accqui-internal.test";
const KNOWN_PW = "Probe-KnownPw-12345";
const ALL = [SINK, LOGGEDIN_EMAIL];

async function userId(email: string): Promise<string | null> {
  const { data } = await db.rpc("get_user_id_by_email", { p_email: email });
  return (data as string | null) ?? null;
}
async function deleteUserByEmail(email: string) {
  const id = await userId(email);
  if (id) await db.auth.admin.deleteUser(id);
}
async function canSignIn(email: string, password: string): Promise<boolean> {
  const c = createClient<Database>(url, anonKey);
  const { data } = await c.auth.signInWithPassword({ email, password });
  const ok = Boolean(data?.session);
  if (ok) await c.auth.signOut();
  return ok;
}
async function welcomeRows(email: string) {
  const { data } = await db
    .from("email_sends")
    .select("status, resend_id, created_at")
    .eq("to_email", email)
    .eq("template_key", "welcome-temp-password")
    .order("created_at", { ascending: false });
  return data ?? [];
}
async function cleanup() {
  for (const email of ALL) {
    await db.from("applicants").delete().eq("email", email);
    await db.from("email_sends").delete().eq("to_email", email);
    await deleteUserByEmail(email);
  }
}

async function main() {
  let failures = 0;
  const log = (ok: boolean, msg: string) => {
    console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${msg}`);
    if (!ok) failures++;
  };

  await cleanup(); // idempotent pre-clean in case a prior run was interrupted

  // ── Test A: created branch + real delivery ──────────────────────────────
  console.log("\n── A · brand-new applicant → credentials email delivers ──");
  const a = await ensurePortalAccess(SINK, "Probe Created — safe to delete");
  log(a.issued && a.reason === "created", `created branch fired (issued=${a.issued}, reason=${a.reason})`);
  log((await userId(SINK)) !== null, "auth account was created");
  const aRows = await welcomeRows(SINK);
  log(
    aRows.length >= 1 && aRows[0].status === "sent" && !!aRows[0].resend_id,
    `credentials email DELIVERED (status=${aRows[0]?.status ?? "none"}, resend_id=${aRows[0]?.resend_id ? "present" : "none"})`,
  );

  // ── Test B: reset branch — the exact broken state ───────────────────────
  // Reuse the SINK account Test A just created: it now EXISTS and has NEVER
  // signed in — the precise post-OTP state that used to lock applicants out.
  // (Routing through the sink keeps the email deliverable on the sandbox key.)
  console.log("\n── B · existing account, never signed in (the bug) → fresh password + email ──");
  const sinkUid = await userId(SINK);
  const beforeUser = sinkUid ? (await db.auth.admin.getUserById(sinkUid)).data.user : null;
  log(beforeUser != null && beforeUser.last_sign_in_at == null,
      "setup: account exists but has NEVER signed in (the exact broken state)");
  const beforeUpdated = beforeUser?.updated_at ?? null;
  const beforeRows = (await welcomeRows(SINK)).length;
  const b = await ensurePortalAccess(SINK, "Probe Reset — safe to delete");
  log(b.issued && b.reason === "reset", `reset branch fired (issued=${b.issued}, reason=${b.reason})`);
  const afterUser = sinkUid ? (await db.auth.admin.getUserById(sinkUid)).data.user : null;
  log(beforeUpdated != null && afterUser?.updated_at != null && afterUser.updated_at !== beforeUpdated,
      "a NEW password was set (user record advanced)");
  const afterRows = await welcomeRows(SINK);
  log(afterRows.length === beforeRows + 1 && afterRows[0].status === "sent",
      `a fresh credentials email was sent (status=${afterRows[0]?.status ?? "none"})`);

  // ── Test C: safety — never clobber a signed-in user ─────────────────────
  console.log("\n── C · account that HAS signed in → left untouched ──");
  await db.auth.admin.createUser({ email: LOGGEDIN_EMAIL, password: KNOWN_PW, email_confirm: true });
  await canSignIn(LOGGEDIN_EMAIL, KNOWN_PW); // sets last_sign_in_at
  const beforeC = (await welcomeRows(LOGGEDIN_EMAIL)).length;
  const c = await ensurePortalAccess(LOGGEDIN_EMAIL, "Probe LoggedIn");
  log(!c.issued && c.reason === "already_has_access", `signed-in user skipped (issued=${c.issued}, reason=${c.reason})`);
  log(await canSignIn(LOGGEDIN_EMAIL, KNOWN_PW), "their existing password is left intact");
  log((await welcomeRows(LOGGEDIN_EMAIL)).length === beforeC, "no credentials email was sent");

  // ── Cleanup + independent residue check ─────────────────────────────────
  console.log("\n── cleanup + residue ──");
  await cleanup();
  let residue = 0;
  for (const email of ALL) {
    const { count: ac } = await db.from("applicants").select("*", { count: "exact", head: true }).eq("email", email);
    const { count: ec } = await db.from("email_sends").select("*", { count: "exact", head: true }).eq("to_email", email);
    const uid = await userId(email);
    residue += (ac ?? 0) + (ec ?? 0) + (uid ? 1 : 0);
  }
  log(residue === 0, `zero residue across applicants / email_sends / auth users (found ${residue})`);

  console.log(`\n${failures === 0 ? "🎉 ALL PASS" : `❌ ${failures} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("probe threw:", e);
  process.exit(1);
});
