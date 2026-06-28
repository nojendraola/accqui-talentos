// AI review export PDF generator (pdf-lib). Server-only.
//
// Renders ONE candidate's AI review (from candidate_scores) as a clean,
// paginated A4 document: a cover, an identity block, the headline verdict
// (total score + recommended role), the sub-scores, the summary, and the
// strengths / weaknesses / risks / suggested interview questions.
//
// INTERNAL + ADVISORY: this assessment is admin-only. It is never a hiring
// decision and is never shared with the candidate (stated on the cover + footer).
//
// Reuses the shared page/text machinery in ./primitives. Pure pdf-lib, no images.
// FAILURE DISCIPLINE: built fully in memory; the route turns any throw into a
// JSON 500, never a partial PDF.

import { PDFDocument, StandardFonts } from "pdf-lib";
import { legalLine } from "@/lib/legal";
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

export interface AiReviewSubScore {
  label: string;
  value: number | null;
}

export interface AiReviewPdfInput {
  applicantId: string;
  fullName: string;
  email: string;
  /** Roles applied for, already mapped to human labels by the route. */
  rolesApplied: string[];
  /** Recommended role label (ROLE_LABELS), resolved by the route, or null. */
  recommendedRoleLabel: string | null;
  totalScore: number | null;
  subScores: AiReviewSubScore[];
  summary: string | null;
  strengths: string[];
  weaknesses: string[];
  risks: string[];
  suggestedQuestions: string[];
  model: string | null;
  /** When the review was generated (ISO). */
  reviewedAt: string;
  /** When this export was generated — supplied by the route. */
  exportedAt: Date;
}

function ensureSpace(ctx: Ctx, cur: Cursor, needed: number): void {
  if (cur.y - needed < MIN_Y) {
    cur.page = addPage(ctx);
    cur.y = PAGE_H - MARGIN;
  }
}

/** A muted "Label" line followed by its wrapped value. Skips empties. */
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

/** A bold heading, then each non-empty item as a "- <item>" wrapped line. */
function bulletList(ctx: Ctx, cur: Cursor, heading: string, items: string[]): void {
  const clean = (items ?? []).map((i) => (i ?? "").trim()).filter(Boolean);
  if (clean.length === 0) return;
  ensureSpace(ctx, cur, 40);
  cur.y -= 20;
  drawWrapped(ctx, cur, heading, { font: ctx.bold, size: 13, color: INK, leading: 17 });
  cur.y -= 2;
  for (const item of clean) {
    ensureSpace(ctx, cur, 18);
    cur.y -= 4;
    drawWrapped(ctx, cur, `- ${item}`, { font: ctx.regular, size: 11, color: INK, leading: 15 });
  }
}

function drawCover(ctx: Ctx): Cursor {
  const page = addPage(ctx);
  let y = PAGE_H - 96;

  const wordmark = "accqui";
  page.drawText(wordmark, { x: MARGIN, y, size: 30, font: ctx.bold, color: INK });
  page.drawText(".", {
    x: MARGIN + ctx.bold.widthOfTextAtSize(wordmark, 30),
    y,
    size: 30,
    font: ctx.bold,
    color: BLUE,
  });

  y -= 50;
  page.drawText("AI review", { x: MARGIN, y, size: 24, font: ctx.bold, color: INK });

  y -= 16;
  page.drawText("Internal advisory assessment. Not a hiring decision.", {
    x: MARGIN,
    y,
    size: 9.5,
    font: ctx.regular,
    color: MUTED,
  });

  y -= 16;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 0.75,
    color: HAIRLINE,
  });

  return { page, y };
}

function drawIdentity(ctx: Ctx, cur: Cursor, input: AiReviewPdfInput): void {
  field(ctx, cur, "Name", input.fullName || "Unnamed applicant");
  field(ctx, cur, "Email", input.email);
  field(ctx, cur, "Roles applied", input.rolesApplied.join(", "));
  field(ctx, cur, "Reviewed", formatDateTime(input.reviewedAt));
  field(ctx, cur, "Exported", formatDateTime(input.exportedAt));
  field(ctx, cur, "Model", input.model);
  field(ctx, cur, "Application ID", input.applicantId);
}

function drawVerdict(ctx: Ctx, cur: Cursor, input: AiReviewPdfInput): void {
  ensureSpace(ctx, cur, 72);
  cur.y -= 40;
  const scoreText = input.totalScore == null ? "—" : String(input.totalScore);
  cur.page.drawText(sanitise(ctx, scoreText), {
    x: MARGIN,
    y: cur.y,
    size: 34,
    font: ctx.bold,
    color: BLUE,
  });
  cur.page.drawText("total score", {
    x: MARGIN + ctx.bold.widthOfTextAtSize(scoreText, 34) + 10,
    y: cur.y + 7,
    size: 11,
    font: ctx.regular,
    color: MUTED,
  });
  if (input.recommendedRoleLabel) {
    cur.y -= 4;
    drawWrapped(ctx, cur, `Recommended role: ${input.recommendedRoleLabel}`, {
      font: ctx.regular,
      size: 12,
      color: INK,
      leading: 16,
    });
  }
}

function drawSubScores(ctx: Ctx, cur: Cursor, input: AiReviewPdfInput): void {
  if (input.subScores.length === 0) return;
  ensureSpace(ctx, cur, 40);
  cur.y -= 24;
  drawWrapped(ctx, cur, "Scores", { font: ctx.bold, size: 14, color: INK, leading: 18 });
  for (const s of input.subScores) {
    ensureSpace(ctx, cur, 18);
    cur.y -= 16;
    cur.page.drawText(sanitise(ctx, s.label), {
      x: MARGIN,
      y: cur.y,
      size: 11,
      font: ctx.regular,
      color: INK,
    });
    const val = s.value == null ? "—" : String(s.value);
    cur.page.drawText(sanitise(ctx, val), {
      x: PAGE_W - MARGIN - ctx.bold.widthOfTextAtSize(val, 11),
      y: cur.y,
      size: 11,
      font: ctx.bold,
      color: INK,
    });
  }
}

function drawSummary(ctx: Ctx, cur: Cursor, input: AiReviewPdfInput): void {
  const s = (input.summary ?? "").trim();
  if (!s) return;
  ensureSpace(ctx, cur, 44);
  cur.y -= 24;
  drawWrapped(ctx, cur, "Summary", { font: ctx.bold, size: 14, color: INK, leading: 18 });
  cur.y -= 4;
  drawWrapped(ctx, cur, s, { font: ctx.regular, size: 11, color: INK, leading: 16 });
}

/**
 * Builds the AI review export PDF in memory and returns its bytes. Throws on
 * document-level failure — the caller must turn that into a JSON error and must
 * NOT send a partial body.
 */
export async function generateAiReviewPdf(input: AiReviewPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`AI review: ${input.fullName || input.email}`);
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
    footerLine1: `Generated by Accqui · ${formatDate(input.exportedAt)} · Internal AI assessment, advisory only. Not a hiring decision and never shared with the candidate.`,
    footerLine2: legalLine(),
  };

  const cur = drawCover(ctx);
  drawIdentity(ctx, cur, input);
  drawVerdict(ctx, cur, input);
  drawSubScores(ctx, cur, input);
  drawSummary(ctx, cur, input);
  bulletList(ctx, cur, "Strengths", input.strengths);
  bulletList(ctx, cur, "Weaknesses", input.weaknesses);
  bulletList(ctx, cur, "Risks", input.risks);
  bulletList(ctx, cur, "Suggested interview questions", input.suggestedQuestions);

  return doc.save();
}
