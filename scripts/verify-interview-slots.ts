/**
 * Verifies the candidate slot-select path end to end (the unauthenticated action
 * the /book page calls). Sets up a real applicant + interview with offered slots,
 * then: (1) rejects a non-offered time, (2) books an offered time and advances
 * the applicant to interview_booked, (3) is idempotent once booked. Self-cleaning.
 * Run: npx tsx scripts/verify-interview-slots.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { selectInterviewSlot } from "../src/app/book/[interviewId]/actions";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const EMAIL = "probe-interview-slots@accqui-internal.test";

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`); if (!ok) failures++; };

  await db.from("applicants").delete().eq("email", EMAIL);

  const { data: app } = await db
    .from("applicants")
    .insert({ full_name: "Probe Slots — safe to delete", email: EMAIL, draft: false, status: "interview_invited" })
    .select("id").single();
  const applicantId = app!.id;

  const slotA = new Date(Date.now() + 3 * 86400_000); slotA.setUTCMinutes(0, 0, 0);
  const slotB = new Date(Date.now() + 4 * 86400_000); slotB.setUTCMinutes(0, 0, 0);
  const nonOffered = new Date(Date.now() + 9 * 86400_000); nonOffered.setUTCMinutes(0, 0, 0);
  const offered = [
    { start: slotA.toISOString(), durationMinutes: 30 },
    { start: slotB.toISOString(), durationMinutes: 45 },
  ];

  const { data: iv } = await db
    .from("interviews")
    .insert({ applicant_id: applicantId, outcome: "pending", offered_slots: offered as never })
    .select("id").single();
  const interviewId = iv!.id;

  // 1 · a time that was NOT offered is rejected (no DB write).
  const r1 = await selectInterviewSlot(interviewId, nonOffered.toISOString());
  log(!r1.ok, `non-offered time is rejected${r1.ok ? " (it was wrongly accepted)" : ""}`);
  const { data: afterReject } = await db.from("interviews").select("scheduled_at").eq("id", interviewId).single();
  log(afterReject?.scheduled_at == null, `rejected attempt left scheduled_at null`);

  // 2 · an offered time books it + advances the applicant. (selectInterviewSlot
  //     also calls revalidatePath, which throws in a bare tsx script — caught
  //     by the action, but the DB writes land first, so we assert on DB state.)
  const sameInstant = (a: string | null | undefined, b: Date) =>
    a != null && new Date(a).getTime() === b.getTime();
  await selectInterviewSlot(interviewId, slotA.toISOString());
  const { data: afterBook } = await db.from("interviews").select("scheduled_at, duration_minutes").eq("id", interviewId).single();
  log(sameInstant(afterBook?.scheduled_at, slotA), `booking sets scheduled_at to the chosen slot`);
  log(afterBook?.duration_minutes === 30, `booking sets the slot's duration (30)`);
  const { data: appAfter } = await db.from("applicants").select("status").eq("id", applicantId).single();
  log(appAfter?.status === "interview_booked", `applicant advanced to interview_booked (got ${appAfter?.status})`);

  // 3 · idempotent: booking again does not move the time to slotB.
  await selectInterviewSlot(interviewId, slotB.toISOString());
  const { data: afterSecond } = await db.from("interviews").select("scheduled_at").eq("id", interviewId).single();
  log(sameInstant(afterSecond?.scheduled_at, slotA), `already-booked interview is not re-booked to a different slot`);

  // cleanup (interviews cascade on applicant delete)
  await db.from("applicants").delete().eq("email", EMAIL);
  const { count } = await db.from("applicants").select("*", { count: "exact", head: true }).eq("email", EMAIL);
  log((count ?? 0) === 0, `cleanup: zero residue`);

  console.log(`\n${failures === 0 ? "🎉 slot-select path WORKS" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe threw:", e); process.exit(1); });
