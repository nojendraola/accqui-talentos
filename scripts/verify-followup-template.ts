// Untracked probe (excluded from commits): renders the application-follow-up
// template and asserts the professional copy + resume link + no em-dashes.
// Run: npx tsx scripts/verify-followup-template.ts
import { EMAIL_TEMPLATES } from "@/lib/email/templates";

const URL = "https://accqui.com/join/apply/resume?token=ABC123";
const r = EMAIL_TEMPLATES["application-follow-up"].render({ firstName: "Sam", resumeUrl: URL });

let bad = false;
function check(ok: boolean, msg: string) { console.log((ok ? "ok  : " : "FAIL: ") + msg); if (!ok) bad = true; }

check(/closing soon/i.test(r.subject), "subject conveys 'closing soon'");
check(/closing applications shortly/i.test(r.text) && /closing applications shortly/i.test(r.html), "body says applications are closing shortly");
check(/few minutes|couple of minutes/i.test(r.text) && /few minutes|couple of minutes/i.test(r.html), "body conveys it is quick to finish");
check(/\bCV\b/.test(r.text) && /\bCV\b/.test(r.html), "body mentions the CV / resume");
check(r.text.includes(URL), "resume link present in plain text");
check((r.html.match(new RegExp(URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length >= 2, "resume link present twice in HTML (CTA button + fallback)");
check(r.html.includes("Sam") && r.text.includes("Sam"), "firstName interpolated");

// Professional polish: no em/en dashes (they read as AI-written) and a formal sign-off.
const dashes = /[—–]|&mdash;|&ndash;/;
check(!dashes.test(r.subject) && !dashes.test(r.text) && !dashes.test(r.html), "no em/en dashes anywhere");
check(/With best wishes/.test(r.text) && /The Accqui Team/.test(r.text), "formal sign-off present");

console.log("\n--- SUBJECT ---\n" + r.subject);
console.log("\n--- TEXT ---\n" + r.text);
if (bad) { console.error("\nTEMPLATE CHECK FAILED"); process.exit(1); }
console.log("\nTEMPLATE OK");
