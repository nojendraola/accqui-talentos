// Job description PDF generator (pdf-lib). Server-only.
//
// Renders ONE career vacancy as a clean, paginated A4 document built from the
// same `CareerVacancy` record that drives the web page, so the download can
// never drift from what a candidate read on screen. Pure pdf-lib, no images.
//
// Copy discipline matches the page: nothing here states or implies pay, hours
// or benefits, and the informal-contact and closing-date lines are the shared
// constants from `@/lib/careers/vacancies`, not retyped strings.

import { PDFDocument, StandardFonts } from "pdf-lib";
import { legalLine } from "@/lib/legal";
import {
  ADJUSTMENTS_EMAIL,
  CLOSING_NOTE,
  closingLine,
  informalContactLine,
  type CareerVacancy,
} from "@/lib/careers/vacancies";
import {
  PAGE_W,
  PAGE_H,
  MARGIN,
  CONTENT_W,
  MIN_Y,
  INK,
  MUTED,
  BLUE,
  HAIRLINE,
  TILE_FILL,
  formatDate,
  sanitise,
  wrapText,
  addPage,
  drawWrapped,
  type Ctx,
  type Cursor,
} from "./primitives";

export interface VacancyPdfInput {
  vacancy: CareerVacancy;
  /** Absolute URL of the web page this document mirrors. */
  pageUrl: string;
  /** When the document was produced. */
  generatedAt: Date;
}

// ── Drawing helpers ────────────────────────────────────────────────────────

function ensureSpace(ctx: Ctx, cur: Cursor, needed: number): void {
  if (cur.y - needed < MIN_Y) {
    cur.page = addPage(ctx);
    cur.y = PAGE_H - MARGIN;
  }
}

function kicker(ctx: Ctx, cur: Cursor, text: string): void {
  ensureSpace(ctx, cur, 60);
  cur.y -= 26;
  cur.page.drawLine({
    start: { x: MARGIN, y: cur.y + 4 },
    end: { x: MARGIN + 18, y: cur.y + 4 },
    thickness: 1.2,
    color: BLUE,
  });
  cur.page.drawText(sanitise(ctx, text.toUpperCase()), {
    x: MARGIN + 26,
    y: cur.y,
    size: 8,
    font: ctx.bold,
    color: BLUE,
  });
}

function heading(ctx: Ctx, cur: Cursor, text: string): void {
  cur.y -= 4;
  drawWrapped(ctx, cur, text, { font: ctx.bold, size: 16, color: INK, leading: 20 });
  cur.y -= 4;
}

function paragraph(ctx: Ctx, cur: Cursor, text: string): void {
  drawWrapped(ctx, cur, text, { font: ctx.regular, size: 10.5, color: INK, leading: 15 });
  cur.y -= 6;
}

function bullets(ctx: Ctx, cur: Cursor, items: readonly string[]): void {
  const indent = 14;
  for (const item of items) {
    const lines = wrapText(ctx.regular, sanitise(ctx, item), 10.5, CONTENT_W - indent);
    ensureSpace(ctx, cur, 15 * Math.min(lines.length, 2) + 4);
    let first = true;
    for (const line of lines) {
      if (cur.y - 15 < MIN_Y) {
        cur.page = addPage(ctx);
        cur.y = PAGE_H - MARGIN;
      }
      cur.y -= 15;
      if (first) {
        cur.page.drawText("-", {
          x: MARGIN + 2,
          y: cur.y,
          size: 10.5,
          font: ctx.bold,
          color: BLUE,
        });
        first = false;
      }
      cur.page.drawText(line, {
        x: MARGIN + indent,
        y: cur.y,
        size: 10.5,
        font: ctx.regular,
        color: INK,
      });
    }
    cur.y -= 3;
  }
  cur.y -= 4;
}

function numbered(ctx: Ctx, cur: Cursor, items: readonly string[]): void {
  const indent = 22;
  items.forEach((item, index) => {
    const lines = wrapText(ctx.regular, sanitise(ctx, item), 10.5, CONTENT_W - indent);
    ensureSpace(ctx, cur, 15 * Math.min(lines.length, 2) + 4);
    let first = true;
    for (const line of lines) {
      if (cur.y - 15 < MIN_Y) {
        cur.page = addPage(ctx);
        cur.y = PAGE_H - MARGIN;
      }
      cur.y -= 15;
      if (first) {
        cur.page.drawText(String(index + 1).padStart(2, "0"), {
          x: MARGIN,
          y: cur.y,
          size: 8.5,
          font: ctx.bold,
          color: BLUE,
        });
        first = false;
      }
      cur.page.drawText(line, {
        x: MARGIN + indent,
        y: cur.y,
        size: 10.5,
        font: ctx.regular,
        color: INK,
      });
    }
    cur.y -= 3;
  });
  cur.y -= 4;
}

/** Two-column label/value rows on a tinted panel. Height is measured first so the panel never splits a row. */
function factsPanel(ctx: Ctx, cur: Cursor, rows: readonly [string, string][]): void {
  const labelW = 110;
  const valueW = CONTENT_W - labelW - 28;
  const rowLeading = 13;
  const wrapped = rows.map(([label, value]) => ({
    label,
    lines: wrapText(ctx.bold, sanitise(ctx, value), 10, valueW),
  }));
  const height =
    wrapped.reduce((sum, row) => sum + row.lines.length * rowLeading + 8, 0) + 16;

  ensureSpace(ctx, cur, height + 12);
  const top = cur.y - 12;
  cur.page.drawRectangle({
    x: MARGIN,
    y: top - height,
    width: CONTENT_W,
    height,
    color: TILE_FILL,
    borderColor: HAIRLINE,
    borderWidth: 0.5,
  });

  let y = top - 12;
  for (const row of wrapped) {
    y -= rowLeading;
    cur.page.drawText(sanitise(ctx, row.label.toUpperCase()), {
      x: MARGIN + 14,
      y,
      size: 7.5,
      font: ctx.regular,
      color: MUTED,
    });
    let lineY = y;
    for (const line of row.lines) {
      cur.page.drawText(line, {
        x: MARGIN + 14 + labelW,
        y: lineY,
        size: 10,
        font: ctx.bold,
        color: INK,
      });
      lineY -= rowLeading;
    }
    y = lineY + rowLeading - 8;
  }
  cur.y = top - height - 6;
}

// ── Generator ──────────────────────────────────────────────────────────────

export async function generateVacancyPdf(input: VacancyPdfInput): Promise<Uint8Array> {
  const { vacancy, pageUrl, generatedAt } = input;

  const doc = await PDFDocument.create();
  doc.setTitle(`${vacancy.title} — job description — Accqui`);
  doc.setAuthor("Accqui");
  doc.setSubject(vacancy.summary);
  doc.setCreationDate(generatedAt);
  doc.setModificationDate(generatedAt);

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(regular.getCharacterSet());

  const ctx: Ctx = {
    doc,
    regular,
    bold,
    charset,
    footerLine1: `${legalLine()}`,
    footerLine2: `Job description generated ${formatDate(generatedAt)} from ${pageUrl}. The web page is the current version.`,
  };

  const cur: Cursor = { page: addPage(ctx), y: PAGE_H - MARGIN };

  // ── Masthead ────────────────────────────────────────────────────────────
  cur.page.drawText("Accqui", {
    x: MARGIN,
    y: cur.y - 18,
    size: 18,
    font: bold,
    color: INK,
  });
  const right = "JOB DESCRIPTION";
  cur.page.drawText(right, {
    x: PAGE_W - MARGIN - bold.widthOfTextAtSize(right, 8),
    y: cur.y - 14,
    size: 8,
    font: bold,
    color: BLUE,
  });
  cur.y -= 34;
  cur.page.drawLine({
    start: { x: MARGIN, y: cur.y },
    end: { x: PAGE_W - MARGIN, y: cur.y },
    thickness: 0.75,
    color: HAIRLINE,
  });

  // ── Title block ─────────────────────────────────────────────────────────
  cur.y -= 26;
  cur.page.drawText(sanitise(ctx, `${vacancy.team}  /  ${vacancy.engagement}`.toUpperCase()), {
    x: MARGIN,
    y: cur.y,
    size: 8,
    font: bold,
    color: BLUE,
  });
  cur.y -= 6;
  drawWrapped(ctx, cur, vacancy.title, { font: bold, size: 26, color: INK, leading: 30 });
  cur.y -= 4;
  drawWrapped(ctx, cur, vacancy.summary, { font: regular, size: 12, color: MUTED, leading: 17 });
  cur.y -= 8;

  // ── Facts ───────────────────────────────────────────────────────────────
  factsPanel(ctx, cur, [
    ["Team", vacancy.team],
    ["Type", vacancy.openings > 1 ? `${vacancy.engagement} · ${vacancy.openings} places` : vacancy.engagement],
    ["Level", vacancy.level],
    ["Location", `${vacancy.workPattern}, ${vacancy.location}`],
    ["Reports to", vacancy.reportsTo],
    ["Right to work", "UK right to work required. No visa sponsorship."],
    ["Closing", `${vacancy.closing}. ${CLOSING_NOTE}`],
  ]);

  // ── Before you apply ────────────────────────────────────────────────────
  cur.y -= 8;
  paragraph(ctx, cur, informalContactLine());
  paragraph(ctx, cur, closingLine());

  // ── Sections ────────────────────────────────────────────────────────────
  kicker(ctx, cur, "About the role");
  heading(ctx, cur, "What this role is for");
  for (const p of vacancy.about) paragraph(ctx, cur, p);

  kicker(ctx, cur, "What you will do");
  heading(ctx, cur, "Responsibilities");
  bullets(ctx, cur, vacancy.responsibilities);

  kicker(ctx, cur, "What you will bring");
  heading(ctx, cur, "What we are looking for");
  bullets(ctx, cur, vacancy.requirements);

  kicker(ctx, cur, "Nice to have");
  heading(ctx, cur, "Helpful, not required");
  bullets(ctx, cur, vacancy.niceToHave);

  kicker(ctx, cur, "What you will get");
  heading(ctx, cur, "Why this is worth your time");
  bullets(ctx, cur, vacancy.youWillGet);

  kicker(ctx, cur, "How we hire for this role");
  heading(ctx, cur, "Four steps, no mystery stage");
  numbered(ctx, cur, [
    `Apply. One question at a time, auto-saved. Around 25 to 35 minutes. You can choose up to three roles in one application. Applications close on ${vacancy.closing}.`,
    "A person reads it. Every application is read by someone on the team. Software keeps us organised; it does not decide.",
    `A conversation. ${vacancy.conversation}`,
    "A clear answer. Either way, you hear back, and you can follow your status in your portal.",
  ]);

  kicker(ctx, cur, "How to apply");
  heading(ctx, cur, "Apply online");
  paragraph(
    ctx,
    cur,
    `Apply at ${pageUrl}. Job descriptions describe a direction, not a perfect person. If the problem pulls you in and you can show us how you think, we would rather hear from you.`,
  );

  kicker(ctx, cur, "Right to work, equal opportunities and adjustments");
  paragraph(
    ctx,
    cur,
    "You need to already have the right to work in the UK for the duration of the role. We are not able to sponsor visas.",
  );
  paragraph(
    ctx,
    cur,
    `Accqui is an equal opportunities organisation. We assess applications on judgement, curiosity and evidence, and we welcome people from every background. If you need an adjustment at any stage of the process, email ${ADJUSTMENTS_EMAIL} and we will sort it out with you.`,
  );

  return doc.save();
}
