/**
 * Verifies the application PDF builder AND that the primitives refactor didn't
 * break the move-in builder. Both are pure (no DB, no network, no sharp here),
 * so this just asserts each returns valid, non-trivial PDF bytes.
 * Run: npx tsx scripts/verify-application-pdf.ts
 */
import { generateApplicationPdf } from "../src/lib/pdf/applicationPdf";
import { generateMoveInPdf } from "../src/lib/pdf/moveInPdf";

function isPdf(bytes: Uint8Array): boolean {
  // "%PDF" magic + a non-trivial size.
  return (
    bytes.length > 800 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

async function main() {
  let failures = 0;
  const log = (ok: boolean, m: string) => {
    console.log(`${ok ? "✅ PASS" : "❌ FAIL"}  ${m}`);
    if (!ok) failures++;
  };

  // 1 · Application PDF — long answer, a multi-select array, an emoji, missing
  //     fields, and a role-conditional key all in one document.
  const appBytes = await generateApplicationPdf({
    applicantId: "00000000-0000-0000-0000-000000000000",
    fullName: "Probe Applicant 😀 测试",
    email: "probe@accqui-internal.test",
    statusLabel: "Shortlisted",
    phone: "+44 7700 900123",
    country: "United Kingdom",
    state: null,
    city: "Leeds",
    university: "University of Leeds",
    roles: ["Software engineering", "AI / ML"],
    roleOther: null,
    linkedinUrl: "https://linkedin.com/in/probe",
    portfolioUrl: null,
    githubUrl: "https://github.com/probe",
    twitterUrl: null,
    availability: "Immediately",
    source: "notion",
    createdAt: "2026-06-10T10:00:00.000Z",
    submittedAt: "2026-06-11T12:34:00.000Z",
    exportedAt: new Date("2026-06-18T09:00:00.000Z"),
    answers: [
      { step: 1, questionKey: "course", answer: "Computer Science" },
      { step: 2, questionKey: "about_built_proud", answer: "A ".repeat(600) + "very long answer." },
      { step: 4, questionKey: "issues_experienced", answer: '["Deposit disputes","Hidden fees","Other"]' },
      { step: 6, questionKey: "eng_one_week_build", answer: "I'd ship the move-in record import." },
      { step: 6, questionKey: "unknown_key_no_label", answer: "Renders via the humanise fallback." },
      { step: 5, questionKey: "took_photos_videos", answer: "" }, // empty → skipped
    ],
  });
  log(isPdf(appBytes), `application PDF is valid (${appBytes.length} bytes)`);

  // 2 · Move-in PDF (refactor regression) — empty record, cover page only.
  const moveBytes = await generateMoveInPdf(
    {
      recordId: "rec-probe",
      addressLine: "1 Test Street",
      city: "Leeds",
      postcode: "LS1 1AA",
      moveInDate: "2026-06-01",
      createdAt: "2026-06-01T08:00:00.000Z",
      exportedAt: new Date("2026-06-18T09:00:00.000Z"),
      rooms: [],
      omittedPhotoCount: 0,
    },
    async () => null,
  );
  log(isPdf(moveBytes), `move-in PDF still builds after refactor (${moveBytes.length} bytes)`);

  console.log(`\n${failures === 0 ? "🎉 PDF builders OK" : `❌ ${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error("probe threw:", e);
  process.exit(1);
});
