/**
 * Confirms every email template still renders after the Leeds->London edits,
 * and that no template body leaks "Leeds" (the statutory "Leeds, UK" footer is
 * appended later by the loader, not by these render() fns).
 * Run: npx tsx scripts/verify-email-london.ts
 */
import { EMAIL_TEMPLATES } from "../src/lib/email/templates";

const vars: Record<string, unknown> = {
  fullName: "Test Person", firstName: "Test", name: "Test Person",
  role: "Software engineer", roleLabel: "Software engineer",
  url: "https://accqui.com/x", link: "https://accqui.com/x",
  acceptUrl: "https://accqui.com/record/accept/abc",
  resetUrl: "https://accqui.com/auth/reset?token=abc",
  signInUrl: "https://accqui.com/auth/signin",
  email: "test@example.com", city: "London", code: "123456",
  tempPassword: "Temp-1234", password: "Temp-1234",
  status: "shortlisted", feedback: "Some feedback.", reason: "n/a",
  subjectLine: "x", title: "x", body: "x", bugTitle: "x", severity: "low",
};

function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => { console.log(`${ok ? "✅" : "❌"} ${m}`); if (!ok) failures++; };

  for (const t of Object.values(EMAIL_TEMPLATES)) {
    try {
      const r = t.render(vars);
      const ok =
        typeof r.subject === "string" && r.subject.length > 0 &&
        typeof r.text === "string" && r.text.length > 0 &&
        typeof r.html === "string" && r.html.length > 0;
      const blob = `${r.subject}\n${r.text}\n${r.html}`;
      const leeds = /leeds/i.test(blob);
      log(ok && !leeds, `${t.key}${ok ? "" : " (empty render)"}${leeds ? " (LEEDS LEAK)" : ""}`);
    } catch (e) {
      log(false, `${t.key} threw: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  console.log(`\n${failures === 0 ? `🎉 ${EMAIL_TEMPLATES.length} templates render, all Leeds-free` : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main();
