// Untracked probe (excluded from commits): renders a sample AI review PDF and
// asserts it is a real, non-trivial PDF. Run: npx tsx scripts/verify-ai-review-pdf.ts
import { generateAiReviewPdf } from "@/lib/pdf/aiReviewPdf";

let bad = false;
const ok = (c: boolean, m: string) => { console.log((c ? "ok  : " : "FAIL: ") + m); if (!c) bad = true; };

async function main() {
  const bytes = await generateAiReviewPdf({
    applicantId: "00000000-0000-0000-0000-000000000000",
    fullName: "Aisha O'Brien",
    email: "aisha@example.com",
    rolesApplied: ["Software Engineer", "AI Engineer"],
    recommendedRoleLabel: "AI Engineer",
    totalScore: 82,
    subScores: [
      { label: "Mission alignment", value: 9 },
      { label: "Ownership", value: 8 },
      { label: "Execution", value: 7 },
      { label: "Creativity", value: 8 },
      { label: "Curiosity", value: 9 },
      { label: "Communication", value: 7 },
      { label: "Reliability", value: null },
    ],
    summary: "Strong builder with a clear bias to ship. Repeatedly took ownership of ambiguous problems and drove them to a result.",
    strengths: ["Ships fast and iterates", "Genuine curiosity about renting"],
    weaknesses: ["Limited large-team experience"],
    risks: ["May need mentoring on scope"],
    suggestedQuestions: ["Walk me through the hardest thing you have shipped.", "How do you decide what NOT to build?"],
    model: "claude-sonnet-4-5",
    reviewedAt: "2026-06-20T10:00:00.000Z",
    exportedAt: new Date("2026-06-29T12:00:00.000Z"),
  });

  ok(bytes instanceof Uint8Array, "returns a Uint8Array");
  const head = Buffer.from(bytes.slice(0, 5)).toString("latin1");
  ok(head === "%PDF-", "starts with the %PDF- magic header (got " + JSON.stringify(head) + ")");
  ok(bytes.byteLength > 1000, "non-trivial size (" + bytes.byteLength + " bytes)");

  // A review with no score row would never reach here (route 404s); a review
  // with empty arrays / null fields must still produce a valid PDF.
  const minimal = await generateAiReviewPdf({
    applicantId: "00000000-0000-0000-0000-000000000001",
    fullName: "", email: "x@example.com", rolesApplied: [], recommendedRoleLabel: null,
    totalScore: null, subScores: [], summary: null,
    strengths: [], weaknesses: [], risks: [], suggestedQuestions: [],
    model: null, reviewedAt: "2026-06-20T10:00:00.000Z", exportedAt: new Date(),
  });
  ok(Buffer.from(minimal.slice(0, 5)).toString("latin1") === "%PDF-" && minimal.byteLength > 800, "empty/null review still renders a valid PDF");

  if (bad) { console.error("\nPROBE FAILED"); process.exit(1); }
  console.log("\nALL AI-REVIEW PDF ASSERTIONS PASSED");
}
main().catch((e) => { console.error(e); process.exit(1); });
