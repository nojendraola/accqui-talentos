/**
 * Throwaway: render a REAL submitted applicant's PDF to /tmp so it can be eyeballed.
 * Mirrors the route's data mapping. Run: npx tsx scripts/verify-application-pdf-real.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/types";
import { generateApplicationPdf, type ApplicationAnswer } from "../src/lib/pdf/applicationPdf";
import { STATUS_LABELS, isApplicationStatus } from "../src/lib/admin/status";
import { ROLE_LABELS } from "../src/lib/constants/roles";

const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

async function main() {
  // A real submitted applicant with the most answers, for a representative render.
  const { data: apps } = await db
    .from("applicants")
    .select("id, full_name, email, status, phone, country, state, city, university, role_interests, role_other, linkedin_url, portfolio_url, github_url, twitter_url, availability, source, created_at, submitted_at")
    .eq("draft", false)
    .order("submitted_at", { ascending: false })
    .limit(1);
  const a = apps?.[0];
  if (!a) { console.log("no submitted applicant found"); process.exit(1); }

  const { data: answers } = await db
    .from("candidate_answers")
    .select("step, question_key, answer")
    .eq("applicant_id", a.id)
    .order("step", { ascending: true })
    .order("question_key", { ascending: true });

  const pdfAnswers: ApplicationAnswer[] = (answers ?? []).map((x) => ({ step: x.step, questionKey: x.question_key, answer: x.answer }));
  const bytes = await generateApplicationPdf({
    applicantId: a.id,
    fullName: a.full_name,
    email: a.email,
    statusLabel: isApplicationStatus(a.status) ? STATUS_LABELS[a.status] : String(a.status),
    phone: a.phone, country: a.country, state: a.state, city: a.city, university: a.university,
    roles: (a.role_interests ?? []).filter(Boolean).map((r) => ROLE_LABELS[r] ?? r),
    roleOther: a.role_other, linkedinUrl: a.linkedin_url, portfolioUrl: a.portfolio_url,
    githubUrl: a.github_url, twitterUrl: a.twitter_url, availability: a.availability, source: a.source,
    createdAt: a.created_at, submittedAt: a.submitted_at, exportedAt: new Date(),
    answers: pdfAnswers,
  });

  writeFileSync("/tmp/test-application.pdf", Buffer.from(bytes));
  console.log(`wrote /tmp/test-application.pdf (${bytes.length} bytes) for "${a.full_name}", ${pdfAnswers.length} answers`);
}
main().catch((e) => { console.error(e); process.exit(1); });
