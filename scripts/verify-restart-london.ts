// Untracked integration probe (excluded from commits) for the Restart London campaign.
// Run: npx tsx scripts/verify-restart-london.ts
import { EMAIL_TEMPLATES } from "@/lib/email/templates";
import { parseRestartLondonCsv } from "@/lib/restart-london/csv";

let bad = false;
const ok = (c: boolean, m: string) => { console.log((c ? "ok  : " : "FAIL: ") + m); if (!c) bad = true; };

const tpl = EMAIL_TEMPLATES["restart-london-invite"];
const URL = "https://accqui.com/unsubscribe?token=TOK123";
const r = tpl.render({ firstName: "Aisha", unsubscribeUrl: URL });

// Sender
ok(tpl.fromName === "Team Accqui", "from name = Team Accqui");
ok(tpl.fromEmail === "hello@mail.accqui.com", "from email = hello@mail.accqui.com");

// Copy
ok(/restart london/i.test(r.subject), "subject mentions Restart London");
ok(r.text.includes("Aisha") && r.html.includes("Aisha"), "first name interpolated");
ok(/truth layer/i.test(r.text) && /truth layer/i.test(r.html), "mentions the truth layer");
ok(/Team Accqui/.test(r.text) && /Team Accqui/.test(r.html), "signed off Team Accqui");
ok(r.text.includes("https://accqui.com/join") && r.html.includes("https://accqui.com/join"), "apply link present");
ok(r.text.includes(URL) && r.html.includes(URL), "unsubscribe URL present in text + html");
ok(!/[—–]|&mdash;|&ndash;/.test(r.subject + r.text + r.html), "no em/en dashes");

// Branded design
ok(r.html.includes("logo-wide-1200.png"), "branded: Accqui logo present");
ok(/Apply to Accqui/.test(r.html), "branded: CTA button present");
ok(/#2D5BFF/i.test(r.html), "branded: Accqui blue accent present");
ok(/<table/.test(r.html), "branded: table-based (Outlook-safe) layout");

// CSV parser sanity (unchanged)
const csv = [
  "Full Name,Email Address,Internship Role,INTERVIEW/RESULT",
  "JOHN smith,john@gmail.con,Tech Intern,REJECTED",
  "Aisha Khan,aisha@gmail.com,Designer Intern,",
  "Aisha Khan,AISHA@gmail.com,Designer Intern,SELECTED",
  "Bad Row,notanemail,Tech Intern,",
].join("\n");
const { summary } = parseRestartLondonCsv(csv);
ok(summary.deduped >= 1 && summary.corrected >= 1, "CSV still dedupes + typo-corrects");

if (bad) { console.error("\nPROBE FAILED"); process.exit(1); }
console.log("\nALL RESTART-LONDON ASSERTIONS PASSED");
