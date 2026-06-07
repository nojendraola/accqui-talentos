/**
 * Seed 25 realistic mock applicants across diverse sectors.
 *
 * Each applicant is fully submitted (draft=false, status="new") with:
 *   - realistic UK name + city + email (+mockN@accqui-mock.dev for easy cleanup)
 *   - normalized URLs (LinkedIn always; GitHub for engineering; portfolio for design)
 *   - 1-3 role_interests across the full ROLE_CATEGORIES surface
 *   - all consent flags varied so the admin pipeline sees realistic distribution
 *   - 19 candidate_answers per applicant (covers every question_key in the wizard)
 *   - research_responses fanned for those who consented to research
 *
 * Usage:
 *   npx tsx scripts/seed-mock-applicants.ts
 *
 * Cleanup later (in Supabase SQL editor):
 *   delete from applicants where email like '%@accqui-mock.dev';
 *
 * Reads SUPABASE_SERVICE_ROLE_KEY + NEXT_PUBLIC_SUPABASE_URL from .env.local.
 * Uses the service-role client (RLS bypass) since we're inserting submitted apps.
 */

import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { resolve } from "node:path";
import type { Database } from "../src/lib/supabase/types";

config({ path: resolve(__dirname, "../.env.local") });

const supabase = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

interface Mock {
  full_name: string;
  email: string;
  phone?: string;
  city: string;
  university?: string;
  role_interests: string[];
  role_other?: string;
  linkedin_url: string;
  portfolio_url?: string;
  github_url?: string;
  twitter_url?: string;
  availability: string;
  consent_research: boolean;
  consent_community: boolean;
  consent_beta: boolean;
  daysAgo: number;
  answers?: Partial<Record<string, string>>;
}

const MOCKS: Mock[] = [
  // ─── Engineering ─────────────────────────────────────────────────────────
  { full_name: "Aarav Patel", email: "aarav.patel+mock1@accqui-mock.dev", phone: "+44 7700 900101", city: "Manchester", university: "University of Manchester", role_interests: ["founding-engineer", "full-stack-engineer"], linkedin_url: "https://linkedin.com/in/aarav-patel-mock", github_url: "https://github.com/aaravp-mock", portfolio_url: "https://aaravpatel.dev", availability: "Full-time from January, can start contracting in November.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 14 },
  { full_name: "Sophie Wright", email: "sophie.wright+mock2@accqui-mock.dev", city: "Leeds", role_interests: ["ai-engineer", "founding-engineer"], linkedin_url: "https://linkedin.com/in/sophie-wright-mock", github_url: "https://github.com/sophiew-mock", availability: "Full-time, immediate start. Currently on notice at a Series A startup.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 3 },
  { full_name: "Marcus O'Brien", email: "marcus.obrien+mock3@accqui-mock.dev", city: "Edinburgh", role_interests: ["software-engineering-intern"], linkedin_url: "https://linkedin.com/in/marcus-obrien-mock", github_url: "https://github.com/mobrien-mock", university: "University of Edinburgh", availability: "15 hrs/week alongside final year; full-time from June.", consent_research: true, consent_community: true, consent_beta: false, daysAgo: 21 },
  { full_name: "Priya Sharma", email: "priya.sharma+mock4@accqui-mock.dev", city: "Cambridge", role_interests: ["ai-engineer", "research-intern"], linkedin_url: "https://linkedin.com/in/priyas-mock", github_url: "https://github.com/priyas-mock", university: "University of Cambridge", availability: "Part-time alongside PhD (10-12 hrs/week).", consent_research: true, consent_community: false, consent_beta: true, daysAgo: 7 },
  { full_name: "Daniel Kim", email: "daniel.kim+mock5@accqui-mock.dev", city: "London", role_interests: ["full-stack-engineer"], linkedin_url: "https://linkedin.com/in/daniel-kim-mock", github_url: "https://github.com/dkim-mock", portfolio_url: "https://danielkim.work", availability: "Full-time from next quarter. Open to 4-day weeks.", consent_research: false, consent_community: true, consent_beta: true, daysAgo: 1 },

  // ─── Design ──────────────────────────────────────────────────────────────
  { full_name: "Lola Adeyemi", email: "lola.adeyemi+mock6@accqui-mock.dev", city: "London", role_interests: ["product-designer", "ui-ux-designer"], linkedin_url: "https://linkedin.com/in/lola-adeyemi-mock", portfolio_url: "https://lola.studio", twitter_url: "https://x.com/lola_adeyemi_mock", availability: "Full-time. Currently freelancing, ready to move into something bigger.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 10 },
  { full_name: "Ben Lockwood", email: "ben.lockwood+mock7@accqui-mock.dev", city: "Brighton", role_interests: ["ui-ux-designer"], linkedin_url: "https://linkedin.com/in/ben-lockwood-mock", portfolio_url: "https://benlockwood.design", availability: "Part-time from now (15-20 hrs), full-time conversation in spring.", consent_research: true, consent_community: true, consent_beta: false, daysAgo: 5 },
  { full_name: "Mia Chen", email: "mia.chen+mock8@accqui-mock.dev", city: "Bristol", role_interests: ["graphic-designer", "carousel-designer"], linkedin_url: "https://linkedin.com/in/mia-chen-mock", portfolio_url: "https://miachen.work", availability: "Project-based or part-time. Already managing a Tuesday-Thursday studio routine.", consent_research: false, consent_community: true, consent_beta: false, daysAgo: 18 },

  // ─── Content ─────────────────────────────────────────────────────────────
  { full_name: "Ramona Diaz", email: "ramona.diaz+mock9@accqui-mock.dev", city: "London", role_interests: ["content-head", "script-writer"], linkedin_url: "https://linkedin.com/in/ramona-diaz-mock", portfolio_url: "https://ramonadiaz.com", twitter_url: "https://x.com/ramonadiaz_mock", availability: "Full-time from January. Currently at a media co, looking to do work that matters.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 4 },
  { full_name: "Theo Walsh", email: "theo.walsh+mock10@accqui-mock.dev", city: "Liverpool", role_interests: ["video-creator", "social-media-creator"], linkedin_url: "https://linkedin.com/in/theo-walsh-mock", portfolio_url: "https://theowalshfilms.com", twitter_url: "https://x.com/theowalshfilms_mock", availability: "Freelance, can give 3 days/week.", consent_research: true, consent_community: true, consent_beta: false, daysAgo: 12 },
  { full_name: "Hannah Yusuf", email: "hannah.yusuf+mock11@accqui-mock.dev", city: "Birmingham", role_interests: ["content-creator", "social-media-creator"], linkedin_url: "https://linkedin.com/in/hannah-yusuf-mock", twitter_url: "https://x.com/hannah_yusuf_mock", availability: "Part-time, evenings and weekends. Day job at a charity.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 25 },

  // ─── Community ───────────────────────────────────────────────────────────
  { full_name: "Femi Adeshina", email: "femi.adeshina+mock12@accqui-mock.dev", city: "London", role_interests: ["community-manager"], linkedin_url: "https://linkedin.com/in/femi-adeshina-mock", availability: "Full-time from February. Came out of community work at a fintech, ready for the next thing.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 9 },
  { full_name: "Sara Khan", email: "sara.khan+mock13@accqui-mock.dev", city: "Sheffield", university: "University of Sheffield", role_interests: ["university-ambassador"], linkedin_url: "https://linkedin.com/in/sara-khan-mock", availability: "Term-time. ~6 hrs/week, evenings and weekends.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 16 },

  // ─── Research ────────────────────────────────────────────────────────────
  { full_name: "Anna Kowalski", email: "anna.kowalski+mock14@accqui-mock.dev", city: "Oxford", university: "University of Oxford", role_interests: ["research-lead", "research-intern"], linkedin_url: "https://linkedin.com/in/anna-kowalski-mock", portfolio_url: "https://annakowalski.research", availability: "Full-time. Finishing a year of post-doc work in housing economics.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 2 },
  { full_name: "Jules Henderson", email: "jules.henderson+mock15@accqui-mock.dev", city: "Nottingham", university: "University of Nottingham", role_interests: ["research-intern"], linkedin_url: "https://linkedin.com/in/jules-henderson-mock", availability: "Career switcher. Have ~3 months runway to ramp in full-time.", consent_research: true, consent_community: true, consent_beta: false, daysAgo: 11 },

  // ─── Product & Operations ────────────────────────────────────────────────
  { full_name: "Olivia Bennett", email: "olivia.bennett+mock16@accqui-mock.dev", city: "London", role_interests: ["product-ops-intern", "business-strategy-intern"], linkedin_url: "https://linkedin.com/in/olivia-bennett-mock", availability: "Full-time from September. Currently completing an MBA.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 6 },
  { full_name: "Rashid Ahmed", email: "rashid.ahmed+mock17@accqui-mock.dev", city: "Glasgow", role_interests: ["operations-intern"], linkedin_url: "https://linkedin.com/in/rashid-ahmed-mock", availability: "Part-time, ~15 hrs/week to start.", consent_research: true, consent_community: false, consent_beta: false, daysAgo: 20 },
  { full_name: "Camille Dupont", email: "camille.dupont+mock18@accqui-mock.dev", city: "London", role_interests: ["business-strategy-intern"], linkedin_url: "https://linkedin.com/in/camille-dupont-mock", portfolio_url: "https://camilledupont.notion.site/portfolio", availability: "Full-time. Just finished a stint at a strategy consultancy.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 8 },

  // ─── Partnerships ────────────────────────────────────────────────────────
  { full_name: "Isabel Romero", email: "isabel.romero+mock19@accqui-mock.dev", city: "London", role_interests: ["partnership-intern"], linkedin_url: "https://linkedin.com/in/isabel-romero-mock", availability: "Full-time. Coming from PropTech BD; deep network with letting agents and councils.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 13 },

  // ─── Legal ───────────────────────────────────────────────────────────────
  { full_name: "Harriet Northcott", email: "harriet.northcott+mock20@accqui-mock.dev", city: "London", university: "UCL Faculty of Laws", role_interests: ["legal-policy-intern"], linkedin_url: "https://linkedin.com/in/harriet-northcott-mock", availability: "Part-time alongside the LPC, ~12 hrs/week.", consent_research: true, consent_community: true, consent_beta: false, daysAgo: 4 },

  // ─── Other (custom roles) ────────────────────────────────────────────────
  { full_name: "Karim Boutros", email: "karim.boutros+mock21@accqui-mock.dev", city: "London", role_interests: ["other"], role_other: "Growth marketing — paid social + lifecycle email", linkedin_url: "https://linkedin.com/in/karim-boutros-mock", portfolio_url: "https://karimboutros.work", availability: "Full-time. Built growth at two PropTech startups.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 17 },
  { full_name: "Sienna Robertson", email: "sienna.robertson+mock22@accqui-mock.dev", city: "Cardiff", role_interests: ["other"], role_other: "Customer success — onboarding and retention for early users", linkedin_url: "https://linkedin.com/in/sienna-robertson-mock", availability: "Full-time from November.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 22 },
  { full_name: "Tom Whitaker", email: "tom.whitaker+mock23@accqui-mock.dev", city: "Newcastle", role_interests: ["other"], role_other: "Events lead — meetups, hackathons, founder dinners", linkedin_url: "https://linkedin.com/in/tom-whitaker-mock", availability: "Part-time, project-based to start.", consent_research: true, consent_community: true, consent_beta: false, daysAgo: 6 },
  { full_name: "Eva Lindberg", email: "eva.lindberg+mock24@accqui-mock.dev", city: "London", role_interests: ["other"], role_other: "Founder's chief-of-staff — operations, hiring, recruitment ops", linkedin_url: "https://linkedin.com/in/eva-lindberg-mock", availability: "Full-time, immediate.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 15 },
  { full_name: "Noah Williams", email: "noah.williams+mock25@accqui-mock.dev", city: "Coventry", university: "University of Warwick", role_interests: ["software-engineering-intern", "ai-engineer"], linkedin_url: "https://linkedin.com/in/noah-williams-mock", github_url: "https://github.com/noahwilliams-mock", availability: "Term-time and summer placement. Open to Year-in-Industry from June.", consent_research: true, consent_community: true, consent_beta: true, daysAgo: 28 },
];

// Realistic answer banks
const BANK = {
  frustrating: [
    "Letting agents who go silent the moment you ask about repairs.",
    "The deposit hold-up. Got 60% back six weeks after move-out with no breakdown.",
    "The viewing felt rushed. They didn't want me to inspect anything properly.",
    "The hidden fees. I budgeted for first month + deposit. Reality was nearly double.",
    "Living with mould the agent insisted was 'condensation' and refused to address.",
    "Being asked for 12 months' rent up front because I'm self-employed.",
    "Getting evicted under section 21 with two months' notice after asking for a fix.",
    "Inventories that miss obvious damage on day one, then 'find' it on day out.",
  ],
  wished: [
    "A way to document everything on move-in day that the landlord couldn't dispute later.",
    "Honest reviews of landlords and agents. Not Trustpilot — actually verified by past tenants.",
    "A neutral middle person for deposit disputes that didn't take 12 weeks.",
    "Standardised, plain-English tenancy agreements. The 40-page PDF is theatre.",
    "An app that just told me what's legal and what's not in the moment.",
    "A way to flag a property publicly before someone else gets caught out.",
    "Photo timestamping I could trust in a small claims court.",
  ],
  aiWish: [
    "Draft the polite-but-firm letter when something needs fixing. I freeze on those.",
    "Tell me exactly what the law says about my situation, in plain English.",
    "Read my contract and flag anything unusual before I sign.",
    "Track every promise the agent has made via email, ready to throw back at them.",
    "Help me cite the right Act and Section without hiring a lawyer.",
    "Watch for the 14-day return on my deposit and chase automatically.",
  ],
  viewing: [
    "The actual rent — not the 'from' price. And what bills aren't included.",
    "Real photos of the bathroom. Every listing crops the bathroom mysteriously.",
    "How long the last tenant stayed. High turnover is a flag.",
    "EPC rating clearly, not buried.",
    "Damp history. Energy bills the last tenant paid. Phone signal in the bedroom.",
  ],
  afterMoving: [
    "Boiler died week three. Two weeks to get fixed.",
    "Mould bloom in the bedroom that wasn't visible at viewing.",
    "Loose floorboards under the carpet upstairs.",
    "Cold spots on the back wall — clearly inadequate insulation.",
    "The shower drained slow and got worse. Six weeks before a plumber came.",
  ],
  oneProblem: [
    "Just give me a way to prove what condition a flat was in on day one. That's the entire dispute resolved.",
    "Stop landlords from getting away with vague deductions. Make them itemise with evidence.",
    "Make repair requests legally weighty automatically. So one email starts the clock.",
    "Help me find a flat where the landlord has a track record of being decent.",
    "Generate the letter I'd never write myself.",
    "End the deposit hold-up. Money out within 14 days or auto-released.",
    "Make tenants' rights actually enforceable without lawyers.",
  ],
  deduction: [
    "£180 for 'professional cleaning' even though I scrubbed it for two days.",
    "£420 for a wall scuff that was in the check-in inventory.",
    "£90 'admin fee' that didn't match anything in my contract.",
    "A £600 'wear and tear' charge with no itemised breakdown.",
  ],
};

const pick = <T,>(arr: T[], i: number): T => arr[i % arr.length];
const yn = (i: number, biasYes = true): "yes" | "no" => (biasYes ? (i % 5 !== 0 ? "yes" : "no") : (i % 5 === 0 ? "yes" : "no"));

function buildAnswers(i: number, mock: Mock) {
  const a = (key: string, def: string, step: number) =>
    ({ question_key: key, answer: mock.answers?.[key] ?? def, step });

  const issueOptions = ["deposit_disputes", "maintenance_issues", "scam_listings", "hidden_fees", "guarantor_problems", "utility_setup_problems", "poor_communication"];
  const issueSubset = issueOptions.filter((_, idx) => (i + idx) % 3 === 0);

  return [
    // Step 4 — Renting experience
    a("ever_rented", yn(i, true), 4),
    a("most_frustrating_part", pick(BANK.frustrating, i), 4),
    a("issues_experienced", JSON.stringify(issueSubset.length ? issueSubset : [issueOptions[i % issueOptions.length]]), 4),
    a("issue_story", "Reported damp via email Feb 6, chased Feb 13, Feb 20, Mar 1. Landlord finally booked someone Mar 21 — six weeks after first report. They sent someone to 'inspect' twice without fixing anything. I documented everything in a Notion timeline.", 4),
    a("wished_existed", pick(BANK.wished, i), 4),
    a("ai_assistant_wish", pick(BANK.aiWish, i), 4),

    // Step 5a — Viewing experience
    a("viewing_info_wanted", pick(BANK.viewing, i), 5),
    a("property_matched_listing", yn(i + 1, false), 5),
    a("issues_after_moving", pick(BANK.afterMoving, i), 5),

    // Step 5b — Move-in evidence
    a("took_photos_videos", yn(i, true), 5),
    a("capture_tool", pick(["phone_camera", "whatsapp", "phone_camera", "inventory_report", "phone_camera"], i), 5),
    a("storage_location", pick(["iPhone camera roll", "WhatsApp 'me' chat", "Google Photos", "Dropbox folder", "scattered across three apps tbh"], i), 5),
    a("needed_later", yn(i, true), 5),
    a("easy_to_find", yn(i + 2, false), 5),

    // Step 5c — Deposit
    a("unfair_deduction", yn(i + 1, true), 5),
    a("deduction_reason", pick(BANK.deduction, i), 5),
    a("had_evidence", yn(i, true), 5),
    a("challenge_successful", yn(i + 3, false), 5),

    // Step 6 — Product discovery
    a("one_problem_to_solve", pick(BANK.oneProblem, i), 6),
  ];
}

const RESEARCH_CAT: Record<string, string> = {
  ever_rented: "other", most_frustrating_part: "other", issues_experienced: "other", issue_story: "other",
  wished_existed: "other", ai_assistant_wish: "other",
  viewing_info_wanted: "property_condition", property_matched_listing: "property_condition", issues_after_moving: "move_in_problems",
  took_photos_videos: "move_in_problems", capture_tool: "move_in_problems", storage_location: "move_in_problems",
  needed_later: "move_in_problems", easy_to_find: "move_in_problems",
  unfair_deduction: "deposit_disputes", deduction_reason: "deposit_disputes", had_evidence: "deposit_disputes", challenge_successful: "deposit_disputes",
  one_problem_to_solve: "other",
};

async function main() {
  console.log(`\nSeeding ${MOCKS.length} mock applicants…\n`);
  let created = 0, skipped = 0;

  for (let i = 0; i < MOCKS.length; i++) {
    const m = MOCKS[i];

    // Idempotent: skip if email already present
    const { data: existing } = await supabase.from("applicants").select("id").eq("email", m.email).maybeSingle();
    if (existing) {
      console.log(`  ⊙  ${String(i + 1).padStart(2)}/${MOCKS.length}  ${m.full_name.padEnd(24)} — exists, skipping`);
      skipped++;
      continue;
    }

    const submittedAt = new Date(Date.now() - m.daysAgo * 86_400_000).toISOString();

    const { data: applicant, error: appErr } = await supabase.from("applicants").insert({
      full_name: m.full_name,
      email: m.email,
      phone: m.phone ?? null,
      city: m.city,
      university: m.university ?? null,
      role_interests: m.role_interests,
      role_other: m.role_other ?? null,
      linkedin_url: m.linkedin_url,
      portfolio_url: m.portfolio_url ?? null,
      github_url: m.github_url ?? null,
      twitter_url: m.twitter_url ?? null,
      availability: m.availability,
      consent_research: m.consent_research,
      consent_community: m.consent_community,
      consent_beta: m.consent_beta,
      draft: false,
      submitted_at: submittedAt,
      status: "new",
      source: "seed_script",
    }).select("id").single();

    if (appErr || !applicant) {
      console.log(`  ✗  ${String(i + 1).padStart(2)}/${MOCKS.length}  ${m.full_name.padEnd(24)} — ${appErr?.message}`);
      continue;
    }

    const answers = buildAnswers(i, m);
    let answerErrors = 0;
    for (const ans of answers) {
      const { error } = await supabase.from("candidate_answers").insert({
        applicant_id: applicant.id,
        question_key: ans.question_key,
        answer: ans.answer,
        step: ans.step,
      });
      if (error) {
        answerErrors++;
        if (answerErrors <= 1) console.log(`        answer "${ans.question_key}" failed: ${error.message}`);
      }
    }

    if (m.consent_research) {
      for (const ans of answers) {
        const cat = RESEARCH_CAT[ans.question_key];
        if (!cat) continue;
        await supabase.from("research_responses").insert({
          applicant_id: applicant.id,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          category: cat as any,
          question_key: ans.question_key,
          answer: ans.answer,
          consent: true,
        });
      }
    }

    created++;
    console.log(`  ✓  ${String(i + 1).padStart(2)}/${MOCKS.length}  ${m.full_name.padEnd(24)} · ${m.city.padEnd(12)} · ${m.role_interests.join("+").slice(0, 36)}${answerErrors ? ` (${answerErrors} answer errs)` : ""}`);
  }

  console.log(`\nDone. created=${created}  skipped=${skipped}  total=${MOCKS.length}`);
  console.log(`Cleanup later:  delete from applicants where email like '%@accqui-mock.dev';\n`);
}

main().catch((err) => {
  console.error("Seeder crashed:", err);
  process.exit(1);
});
