// Application export PDF generator (pdf-lib). Server-only.
//
// Renders ONE applicant's full application as a clean, paginated A4 document:
// a cover with identity + status + timestamps, a details block (location,
// university, links, roles), then every saved answer grouped by section.
//
// Reuses the shared page/text machinery in ./primitives so wrapping,
// pagination, the WinAnsi "?" fallback, fonts and the palette are defined
// once. No images, so no sharp dependency — this builder is pure pdf-lib.
//
// FAILURE DISCIPLINE: the whole document is built in memory and returned as
// bytes; the route turns any throw into a JSON 500, never a partial PDF.

import { PDFDocument, StandardFonts } from "pdf-lib";
import { legalLine } from "@/lib/legal";
import { humaniseQuestionKey } from "@/lib/admin/status";
import {
  PAGE_W,
  PAGE_H,
  MARGIN,
  MIN_Y,
  INK,
  MUTED,
  BLUE,
  HAIRLINE,
  formatDate,
  formatDateTime,
  sanitise,
  addPage,
  drawWrapped,
  type Ctx,
  type Cursor,
} from "./primitives";

// ── Input shape (the route maps DB rows into this) ─────────────────────────

export interface ApplicationAnswer {
  step: number;
  questionKey: string;
  answer: string | null;
}

export interface ApplicationPdfInput {
  applicantId: string;
  fullName: string;
  email: string;
  /** Friendly status label (STATUS_LABELS[...]), resolved by the route. */
  statusLabel: string;
  phone: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  university: string | null;
  /** Role interests already mapped to human labels. */
  roles: string[];
  roleOther: string | null;
  linkedinUrl: string | null;
  portfolioUrl: string | null;
  githubUrl: string | null;
  twitterUrl: string | null;
  availability: string | null;
  source: string | null;
  /** Applicant row created_at (ISO). */
  createdAt: string;
  /** submitted_at (ISO) or null for a draft. */
  submittedAt: string | null;
  /** The moment this export was generated — supplied by the route handler. */
  exportedAt: Date;
  answers: ApplicationAnswer[];
}

// Section titles by legacyStep, mirroring the apply flow's chapters. Falls
// back to "Section N" for any step we don't have a name for.
const STEP_TITLES: Record<number, string> = {
  1: "Basic information",
  2: "About you",
  3: "Startup thinking & Accqui",
  4: "Your renting story",
  5: "Move-in & moving on",
  6: "Role questions & final",
  7: "After submitting",
};

function stepTitle(step: number): string {
  return STEP_TITLES[step] ?? `Section ${step}`;
}

// Internal flow flags written alongside real answers — they are bookkeeping
// ("a CV was attached", "consent was given"), not questions, so they are left
// out of the human-readable export.
const SKIP_KEYS = new Set([
  "cv_present",
  "portfolio_present",
  "video_present",
  "gdpr_agreed",
]);

// Multi-select answers are stored as a JSON array string; render the labels
// readably. Everything else is returned trimmed. Empty → null (skipped).
function formatAnswer(raw: string | null): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  if (t.startsWith("[") && t.endsWith("]")) {
    try {
      const arr: unknown = JSON.parse(t);
      if (Array.isArray(arr)) {
        const items = arr.map((x) => String(x).trim()).filter(Boolean);
        return items.length ? items.join(", ") : null;
      }
    } catch {
      // Not JSON after all — fall through and render the raw string.
    }
  }
  return t;
}

// ── Drawing helpers ────────────────────────────────────────────────────────

function ensureSpace(ctx: Ctx, cur: Cursor, needed: number): void {
  if (cur.y - needed < MIN_Y) {
    cur.page = addPage(ctx);
    cur.y = PAGE_H - MARGIN;
  }
}

/** A "Label" line (muted) followed by its wrapped value (ink). Skips empties. */
function field(ctx: Ctx, cur: Cursor, label: string, value: string | null): void {
  const v = (value ?? "").trim();
  if (!v) return;
  ensureSpace(ctx, cur, 34);
  cur.y -= 18;
  cur.page.drawText(sanitise(ctx, label), {
    x: MARGIN,
    y: cur.y,
    size: 9,
    font: ctx.regular,
    color: MUTED,
  });
  drawWrapped(ctx, cur, v, { font: ctx.regular, size: 12, color: INK, leading: 16 });
  cur.y -= 6;
}

function drawCover(ctx: Ctx): Cursor {
  const page = addPage(ctx);
  let y = PAGE_H - 96;

  // Wordmark: "accqui" in ink, the full stop in the flow's blue.
  const wordmark = "accqui";
  page.drawText(wordmark, { x: MARGIN, y, size: 30, font: ctx.bold, color: INK });
  page.drawText(".", {
    x: MARGIN + ctx.bold.widthOfTextAtSize(wordmark, 30),
    y,
    size: 30,
    font: ctx.bold,
    color: BLUE,
  });

  y -= 52;
  page.drawText("Application", { x: MARGIN, y, size: 24, font: ctx.bold, color: INK });

  y -= 22;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 0.75,
    color: HAIRLINE,
  });

  return { page, y };
}

function drawIdentity(ctx: Ctx, cur: Cursor, input: ApplicationPdfInput): void {
  field(ctx, cur, "Name", input.fullName || "Unnamed applicant");
  field(ctx, cur, "Email", input.email);
  field(ctx, cur, "Status", input.statusLabel);
  field(
    ctx,
    cur,
    "Submitted",
    input.submittedAt ? formatDateTime(input.submittedAt) : "Draft — not submitted",
  );
  field(ctx, cur, "Exported", formatDateTime(input.exportedAt));

  const location = [input.city, input.state, input.country]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(", ");
  field(ctx, cur, "Location", location);
  field(ctx, cur, "University", input.university);
  field(ctx, cur, "Phone", input.phone);
  field(ctx, cur, "Availability", input.availability);

  const roles = [...input.roles];
  if (input.roleOther && input.roleOther.trim()) roles.push(input.roleOther.trim());
  field(ctx, cur, "Roles of interest", roles.join(", "));

  field(ctx, cur, "LinkedIn", input.linkedinUrl);
  field(ctx, cur, "Portfolio", input.portfolioUrl);
  field(ctx, cur, "GitHub", input.githubUrl);
  field(ctx, cur, "X / Twitter", input.twitterUrl);
  field(ctx, cur, "Source", input.source);
  field(ctx, cur, "Application ID", input.applicantId);
}

function drawAnswers(ctx: Ctx, cur: Cursor, answers: ApplicationAnswer[]): void {
  // Group by step, preserving the route's question_key ordering within a step.
  const byStep = new Map<number, ApplicationAnswer[]>();
  for (const a of answers) {
    if (SKIP_KEYS.has(a.questionKey)) continue; // internal flag, not a question
    const value = formatAnswer(a.answer);
    if (value === null) continue; // skip unanswered
    const list = byStep.get(a.step) ?? [];
    list.push(a);
    byStep.set(a.step, list);
  }

  const steps = [...byStep.keys()].sort((x, y) => x - y);
  if (steps.length === 0) {
    cur.y -= 24;
    drawWrapped(ctx, cur, "No answers were saved for this application.", {
      font: ctx.regular,
      size: 11,
      color: MUTED,
      leading: 16,
    });
    return;
  }

  for (const step of steps) {
    ensureSpace(ctx, cur, 48);
    cur.y -= 22;
    drawWrapped(ctx, cur, stepTitle(step), {
      font: ctx.bold,
      size: 14,
      color: INK,
      leading: 18,
    });
    cur.y -= 2;

    for (const a of byStep.get(step)!) {
      const value = formatAnswer(a.answer);
      if (value === null) continue;
      ensureSpace(ctx, cur, 30);
      cur.y -= 10;
      drawWrapped(ctx, cur, humaniseQuestionKey(a.questionKey), {
        font: ctx.bold,
        size: 10.5,
        color: INK,
        leading: 15,
      });
      drawWrapped(ctx, cur, value, {
        font: ctx.regular,
        size: 11,
        color: INK,
        leading: 15,
      });
    }
  }
}

// ── Entry point ────────────────────────────────────────────────────────────

/**
 * Builds the full application export PDF in memory and returns its bytes.
 * Throws on document-level failure — the caller must turn that into a JSON
 * error and must NOT send a partial body.
 */
export async function generateApplicationPdf(
  input: ApplicationPdfInput,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Application — ${input.fullName || input.email}`);
  doc.setAuthor("Accqui");
  doc.setProducer("Accqui");
  doc.setCreator("Accqui");
  doc.setCreationDate(input.exportedAt);
  doc.setModificationDate(input.exportedAt);

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ctx: Ctx = {
    doc,
    regular,
    bold,
    charset: new Set(regular.getCharacterSet()),
    footerLine1: `Generated by Accqui · ${formatDate(input.exportedAt)} · A point-in-time snapshot of this application.`,
    footerLine2: legalLine(),
  };

  const cur = drawCover(ctx);
  drawIdentity(ctx, cur, input);
  drawAnswers(ctx, cur, input.answers);

  return doc.save();
}
