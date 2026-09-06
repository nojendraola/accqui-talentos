// Job description PDF generator (pdf-lib). Server-only.
//
// Renders ONE career vacancy as a plain, paginated A4 document built from the
// same `CareerVacancy` record that drives the web page, so the download can
// never drift from what a candidate read on screen. Pure pdf-lib, no images.
//
// Deliberately monochrome and unadorned: black text, hairline rules, no tint,
// no colour, no footer. It should print cleanly and read like a document, not
// a web page.
//
// Copy discipline matches the page: nothing here states or implies pay, hours
// or benefits, and the informal-contact line is the shared constant from
// `@/lib/careers/vacancies`, not a retyped string.

import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import {
  ADJUSTMENTS_EMAIL,
  CLOSING_NOTE,
  informalContactLine,
  type CareerVacancy,
} from "@/lib/careers/vacancies";
import {
  PAGE_W,
  PAGE_H,
  MARGIN,
  CONTENT_W,
  sanitise,
  wrapText,
  type Ctx,
} from "./primitives";

export interface VacancyPdfInput {
  vacancy: CareerVacancy;
  /** Absolute URL of the web page this document mirrors; printed as the apply link. */
  pageUrl: string;
  /** When the document was produced. Recorded in metadata only. */
  generatedAt: Date;
}

// ── Monochrome palette ─────────────────────────────────────────────────────

const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.4, 0.4, 0.4);
const RULE = rgb(0.75, 0.75, 0.75);

// Content stops here so nothing runs into the bottom margin. There is no
// footer, so the floor is simply the page margin.
const FLOOR = MARGIN;

interface Cursor {
  page: PDFPage;
  y: number;
}

// ── Page + text helpers (local: the shared ones draw a footer) ─────────────

function newPage(ctx: Ctx): PDFPage {
  return ctx.doc.addPage([PAGE_W, PAGE_H]);
}

function ensureSpace(ctx: Ctx, cur: Cursor, needed: number): void {
  if (cur.y - needed < FLOOR) {
    cur.page = newPage(ctx);
    cur.y = PAGE_H - MARGIN;
  }
}

function drawLines(
  ctx: Ctx,
  cur: Cursor,
  lines: string[],
  opts: { font: PDFFont; size: number; color: ReturnType<typeof rgb>; leading: number; x?: number },
): void {
  for (const line of lines) {
    ensureSpace(ctx, cur, opts.leading);
    cur.y -= opts.leading;
    if (line) {
      cur.page.drawText(line, {
        x: opts.x ?? MARGIN,
        y: cur.y,
        size: opts.size,
        font: opts.font,
        color: opts.color,
      });
    }
  }
}

function wrapped(
  ctx: Ctx,
  cur: Cursor,
  text: string,
  opts: { font: PDFFont; size: number; color: ReturnType<typeof rgb>; leading: number },
): void {
  drawLines(ctx, cur, wrapText(opts.font, sanitise(ctx, text), opts.size, CONTENT_W), opts);
}

function rule(cur: Cursor): void {
  cur.page.drawLine({
    start: { x: MARGIN, y: cur.y },
    end: { x: PAGE_W - MARGIN, y: cur.y },
    thickness: 0.5,
    color: RULE,
  });
}

function heading(ctx: Ctx, cur: Cursor, text: string): void {
  // Keep the heading with at least two lines of what follows it.
  ensureSpace(ctx, cur, 100);
  cur.y -= 22;
  rule(cur);
  cur.y -= 2;
  wrapped(ctx, cur, text, { font: ctx.bold, size: 13, color: BLACK, leading: 20 });
  cur.y -= 2;
}

function paragraph(ctx: Ctx, cur: Cursor, text: string): void {
  wrapped(ctx, cur, text, { font: ctx.regular, size: 10.5, color: BLACK, leading: 15 });
  cur.y -= 6;
}

function list(
  ctx: Ctx,
  cur: Cursor,
  items: readonly string[],
  marker: (index: number) => string,
  indent: number,
): void {
  items.forEach((item, index) => {
    const lines = wrapText(ctx.regular, sanitise(ctx, item), 10.5, CONTENT_W - indent);
    ensureSpace(ctx, cur, 15 * Math.min(lines.length, 2) + 3);
    let first = true;
    for (const line of lines) {
      ensureSpace(ctx, cur, 15);
      cur.y -= 15;
      if (first) {
        cur.page.drawText(marker(index), {
          x: MARGIN,
          y: cur.y,
          size: 10.5,
          font: ctx.regular,
          color: BLACK,
        });
        first = false;
      }
      cur.page.drawText(line, {
        x: MARGIN + indent,
        y: cur.y,
        size: 10.5,
        font: ctx.regular,
        color: BLACK,
      });
    }
    cur.y -= 3;
  });
  cur.y -= 4;
}

const bullets = (ctx: Ctx, cur: Cursor, items: readonly string[]) =>
  list(ctx, cur, items, () => "•", 14);
const numbered = (ctx: Ctx, cur: Cursor, items: readonly string[]) =>
  list(ctx, cur, items, (i) => `${i + 1}.`, 18);

/** Label / value rows separated by hairlines. Height is measured first so the table never splits a row. */
function facts(ctx: Ctx, cur: Cursor, rows: readonly [string, string][]): void {
  const labelW = 100;
  const valueW = CONTENT_W - labelW;
  const leading = 13;
  const wrappedRows = rows.map(([label, value]) => ({
    label,
    lines: wrapText(ctx.regular, sanitise(ctx, value), 10, valueW),
  }));

  cur.y -= 6;
  rule(cur);
  for (const row of wrappedRows) {
    const height = row.lines.length * leading + 10;
    ensureSpace(ctx, cur, height);
    cur.y -= 5;
    const labelY = cur.y - leading;
    cur.page.drawText(sanitise(ctx, row.label), {
      x: MARGIN,
      y: labelY,
      size: 8.5,
      font: ctx.regular,
      color: GREY,
    });
    let lineY = cur.y;
    for (const line of row.lines) {
      lineY -= leading;
      cur.page.drawText(line, {
        x: MARGIN + labelW,
        y: lineY,
        size: 10,
        font: ctx.regular,
        color: BLACK,
      });
    }
    cur.y = lineY - 5;
    rule(cur);
  }
  cur.y -= 6;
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

  const ctx: Ctx = { doc, regular, bold, charset, footerLine1: "", footerLine2: "" };
  const cur: Cursor = { page: newPage(ctx), y: PAGE_H - MARGIN };

  // ── Masthead ────────────────────────────────────────────────────────────
  cur.page.drawText("Accqui", { x: MARGIN, y: cur.y - 16, size: 16, font: bold, color: BLACK });
  const label = "Job description";
  cur.page.drawText(label, {
    x: PAGE_W - MARGIN - regular.widthOfTextAtSize(label, 9),
    y: cur.y - 14,
    size: 9,
    font: regular,
    color: GREY,
  });
  cur.y -= 30;
  rule(cur);

  // ── Title block ─────────────────────────────────────────────────────────
  cur.y -= 22;
  const kicker = [
    vacancy.team,
    vacancy.engagement,
    ...(vacancy.openings > 1 ? [`${vacancy.openings} places`] : []),
  ].join("  /  ");
  cur.page.drawText(sanitise(ctx, kicker), { x: MARGIN, y: cur.y, size: 9, font: regular, color: GREY });
  cur.y -= 6;
  wrapped(ctx, cur, vacancy.title, { font: bold, size: 24, color: BLACK, leading: 28 });
  cur.y -= 4;
  wrapped(ctx, cur, vacancy.summary, { font: regular, size: 11.5, color: BLACK, leading: 16 });
  cur.y -= 6;

  // ── Facts ───────────────────────────────────────────────────────────────
  facts(ctx, cur, [
    ["Level", vacancy.level],
    ["Location", `${vacancy.workPattern}, ${vacancy.location}`],
    ["Reports to", vacancy.reportsTo],
    ["Right to work", "UK right to work required. No visa sponsorship."],
    ["Closing", `${vacancy.closing}. ${CLOSING_NOTE}`],
  ]);

  cur.y -= 4;
  paragraph(ctx, cur, informalContactLine());

  // ── Sections ────────────────────────────────────────────────────────────
  heading(ctx, cur, "About the role");
  for (const p of vacancy.about) paragraph(ctx, cur, p);

  heading(ctx, cur, "What you will do");
  bullets(ctx, cur, vacancy.responsibilities);

  heading(ctx, cur, "What you will bring");
  bullets(ctx, cur, vacancy.requirements);

  heading(ctx, cur, "Nice to have");
  bullets(ctx, cur, vacancy.niceToHave);

  heading(ctx, cur, "What you will get");
  bullets(ctx, cur, vacancy.youWillGet);

  heading(ctx, cur, "How we hire for this role");
  numbered(ctx, cur, [
    "Apply. One question at a time, auto-saved. Around 25 to 35 minutes. You can choose up to three roles in one application.",
    "A person reads it. Every application is read by someone on the team. Software keeps us organised; it does not decide.",
    `A conversation. ${vacancy.conversation}`,
    "A clear answer. Either way, you hear back, and you can follow your status in your portal.",
  ]);

  heading(ctx, cur, "How to apply");
  paragraph(
    ctx,
    cur,
    `Apply at ${pageUrl}. Job descriptions describe a direction, not a perfect person. If the problem pulls you in and you can show us how you think, we would rather hear from you.`,
  );

  heading(ctx, cur, "Equal opportunities and adjustments");
  paragraph(
    ctx,
    cur,
    `Accqui is an equal opportunities organisation. We assess applications on judgement, curiosity and evidence, and we welcome people from every background. If you need an adjustment at any stage of the process, email ${ADJUSTMENTS_EMAIL} and we will sort it out with you.`,
  );

  return doc.save();
}
