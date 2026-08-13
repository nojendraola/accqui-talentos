// Untracked verification probe (excluded from commits) for the merged apply flow.
// Run: npx tsx scripts/verify-flow-screens.ts
import { SCREENS, visibleScreens, screenError } from "@/components/join/flow/screens";
import { writeArray } from "@/components/join/types";

let failed = false;
function assert(cond: boolean, msg: string) {
  if (!cond) { console.error("FAIL:", msg); failed = true; }
  else console.log("ok  :", msg);
}

const topIds = SCREENS.map((s) => s.id);
const expected = [
  "email", "about-you", "roles",
  "role-engineering", "role-ai", "role-founding", "role-design", "role-carousel",
  "role-content", "role-script", "role-social", "role-video", "role-productops",
  "role-strategy", "role-community", "role-ambassador", "role-research",
  "role-partnership", "role-legal", "why-consent", "submit",
];
assert(JSON.stringify(topIds) === JSON.stringify(expected), "top-level order = 21 screens (name merged into email; show-us-more gone)");
assert(SCREENS[0].id === "email" && SCREENS[0].kind === "email-otp", "first card is the email-otp 'Let's start' card");

// No roles selected → 5 always-shown cards.
const visNoRole = visibleScreens({}).map((s) => s.id);
assert(JSON.stringify(visNoRole) === JSON.stringify(["email","about-you","roles","why-consent","submit"]), "no-role visible sequence is exactly 5 cards");

// Role gating unchanged.
const visAi = visibleScreens({ role_interests: writeArray(["ai-engineer"]) }).map((s) => s.id);
assert(visAi.includes("role-ai") && !visAi.includes("role-engineering"), "role gating: ai-engineer shows role-ai only");

// about-you group: links is optional, the 7 basics required.
const about = SCREENS.find((s) => s.id === "about-you")!;
const aboutOk = { country: "United Kingdom", university: "Leeds", course: "CS", year_of_study: "Year 1", phone: "+447700900123", available_start_date: "2026-01-01", internship_duration: "Flexible" };
assert(screenError(about, aboutOk) === null, "about-you passes with the 7 basics filled (links optional)");
assert(screenError(about, { ...aboutOk, country: "" }) !== null, "about-you blocks without country");
assert(screenError(about, { ...aboutOk, phone: "nope" }) !== null, "about-you blocks on bad phone");
assert(about.fields!.some((f) => f.id === "links"), "links is now a field inside about-you");

// why-consent: Why + CV + consent all required.
const why = SCREENS.find((s) => s.id === "why-consent")!;
assert(why.fields!.map((f) => f.id).join(",") === "accqui_attention,cv,gdpr_agreed", "why-consent holds accqui_attention + cv + gdpr");
const whyFull = { accqui_attention: "because", cv_present: "yes", gdpr_agreed: "yes" };
assert(screenError(why, whyFull) === null, "why-consent passes when Why + CV + consent all present");
assert(screenError(why, { ...whyFull, cv_present: "" }) !== null, "why-consent blocks without CV");
assert(screenError(why, { ...whyFull, gdpr_agreed: "" }) !== null, "why-consent blocks without consent");
assert(screenError(why, { ...whyFull, accqui_attention: "" }) !== null, "why-consent blocks without the Why answer");

// CV-skip safety: the skipCv overlay (cv_present='skipped') must NOT bypass the
// other required fields on the merged final card.
assert(screenError(why, { accqui_attention: "because", gdpr_agreed: "yes", cv_present: "skipped" }) === null, "skip-CV advances ONLY when Why + consent are already filled");
assert(screenError(why, { cv_present: "skipped" }) !== null, "skip-CV is blocked while Why + consent are empty (consent gate intact)");

if (failed) { console.error("\nSOME ASSERTIONS FAILED"); process.exit(1); }
console.log("\nALL FLOW ASSERTIONS PASSED");
