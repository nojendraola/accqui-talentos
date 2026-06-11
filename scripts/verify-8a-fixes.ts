/**
 * Sprint 8A evidence — pure, no network, no DB.
 *
 *   1. Never-rented gating: visibleScreens({ ever_rented: "no" }) must not
 *      contain ANY of the 7 renting-experience questions, and every screen
 *      it does contain must be answerable by a never-renter.
 *   2. Template interpolation escaping: a hostile applicant-controlled var
 *      must come out inert in html context and untouched in text context.
 *
 * Run: npx tsx scripts/verify-8a-fixes.ts
 */
import { visibleScreens } from "../src/components/join/flow/screens";
import { interpolate } from "../src/lib/email/template-loader";

let failures = 0;
const check = (name: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

// ── 1. Never-rented gating ──────────────────────────────────────────────────
const RENTING_QUESTIONS = [
  "most_frustrating_part",
  "issues_experienced",
  "viewing_info_wanted",
  "property_matched_listing",
  "took_photos_videos",
  "unfair_deduction",
  // The three Sprint 8A added gates for:
  "wished_existed",
  "ai_assistant_wish",
  "one_problem_to_solve",
];

const neverRented = visibleScreens({ ever_rented: "no" });
const neverIds = new Set(neverRented.map((s) => s.id));
const leaked = RENTING_QUESTIONS.filter((q) => neverIds.has(q));
check(
  "never-renter sees zero renting-experience questions",
  leaked.length === 0,
  leaked.length ? `leaked: ${leaked.join(", ")}` : `${neverRented.length} screens visible`,
);

const requiredForNever = neverRented.filter((s) => s.validate).map((s) => s.id);
const badRequired = requiredForNever.filter((id) => RENTING_QUESTIONS.includes(id));
check(
  "no REQUIRED screen for a never-renter presumes renting",
  badRequired.length === 0,
  `required set: ${requiredForNever.join(", ")}`,
);

// A renter still gets the research questions (the gate must not over-prune).
const renter = visibleScreens({ ever_rented: "yes" });
const renterIds = new Set(renter.map((s) => s.id));
check(
  "renters still see the three re-gated questions",
  ["wished_existed", "ai_assistant_wish", "one_problem_to_solve"].every((q) =>
    renterIds.has(q),
  ),
);

// ── 2. Interpolation escaping ───────────────────────────────────────────────
const hostile = `<img src=x onerror=alert(1)>'"&`;
const htmlOut = interpolate("Hello {{fullName}}!", { fullName: hostile }, { html: true });
check(
  "html context: hostile var is inert",
  !htmlOut.includes("<img") && htmlOut.includes("&lt;img") && htmlOut.includes("&#39;"),
  htmlOut,
);
const textOut = interpolate("Hello {{fullName}}!", { fullName: hostile });
check("text context: var untouched", textOut === `Hello ${hostile}!`);
const arrHtml = interpolate("{{items}}", { items: ["<b>a</b>", "b'c"] }, { html: true });
check(
  "html context: array items escaped",
  !arrHtml.includes("<b>") && arrHtml.includes("&lt;b&gt;") && arrHtml.includes("&#39;"),
  arrHtml,
);

console.log(failures === 0 ? "\nALL 8A CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
