// Shared pdf-lib primitives — server-only. The generic page/layout/text
// helpers used by every Accqui PDF generator (move-in record, application
// export, …). Document-specific drawing (photo grids, cover art, section
// layout) lives in each generator; this module owns ONLY the cross-cutting
// machinery so it is defined once.
//
// A4 portrait, 48pt margins, Helvetica (WinAnsi). User text is sanitised so
// pdf-lib never throws on an un-encodable character — it degrades to "?".

import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib";

// ── Layout constants (A4 portrait, points) ─────────────────────────────────

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const MARGIN = 48;
export const CONTENT_W = PAGE_W - MARGIN * 2;
// Content never descends into the footer zone.
export const MIN_Y = 72;

// ── Palette — mirrors the play tokens (play-base.css) ──────────────────────

export const INK = rgb(0.067, 0.067, 0.067); // --ink #111111
export const MUTED = rgb(0.42, 0.404, 0.373); // --muted #6b675f
export const BLUE = rgb(0.176, 0.357, 1); // --blue #2d5bff
export const HAIRLINE = rgb(0.85, 0.85, 0.87);
export const TILE_FILL = rgb(0.929, 0.929, 0.945); // --paper-2 #ededf1

// ── Date formatting (en-GB, UTC — labelled so nothing is implied) ──────────

export const DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export const DATE_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export function formatDate(iso: string | Date): string {
  return DATE_FMT.format(typeof iso === "string" ? new Date(iso) : iso);
}

export function formatDateTime(iso: string | Date): string {
  return `${DATE_TIME_FMT.format(typeof iso === "string" ? new Date(iso) : iso)} UTC`;
}

// ── Document context + cursor ──────────────────────────────────────────────

export interface Ctx {
  doc: PDFDocument;
  regular: PDFFont;
  bold: PDFFont;
  /** Code points the standard fonts can encode (WinAnsi). */
  charset: Set<number>;
  footerLine1: string;
  footerLine2: string;
}

export interface Cursor {
  page: PDFPage;
  y: number;
}

// ── Text helpers ───────────────────────────────────────────────────────────

/**
 * Standard fonts only encode WinAnsi. User text (notes, answers, addresses)
 * can contain anything, and pdf-lib throws on what it cannot encode — so
 * unsupported characters become "?" rather than crashing the export.
 * Tabs/newlines are normalised; wrapping handles "\n" itself.
 */
export function sanitise(ctx: Ctx, text: string): string {
  let out = "";
  for (const ch of text.replace(/\r\n?/g, "\n").replace(/\t/g, " ")) {
    if (ch === "\n") {
      out += ch;
    } else {
      const cp = ch.codePointAt(0) ?? 0;
      out += ctx.charset.has(cp) ? ch : "?";
    }
  }
  return out;
}

/** Greedy word wrap; hard-splits words wider than the line. */
export function wrapText(
  font: PDFFont,
  text: string,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/ +/).filter((w) => w.length > 0);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (let word of words) {
      // Hard-split a single word that alone exceeds the line width.
      while (font.widthOfTextAtSize(word, size) > maxWidth) {
        let cut = word.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), size) > maxWidth) {
          cut -= 1;
        }
        if (line) {
          lines.push(line);
          line = "";
        }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
      } else {
        if (line) lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

// ── Page + footer ──────────────────────────────────────────────────────────

export function drawFooter(ctx: Ctx, page: PDFPage): void {
  page.drawLine({
    start: { x: MARGIN, y: 46 },
    end: { x: PAGE_W - MARGIN, y: 46 },
    thickness: 0.5,
    color: HAIRLINE,
  });
  page.drawText(ctx.footerLine1, {
    x: MARGIN,
    y: 35,
    size: 7.5,
    font: ctx.regular,
    color: MUTED,
  });
  page.drawText(ctx.footerLine2, {
    x: MARGIN,
    y: 24,
    size: 7.5,
    font: ctx.regular,
    color: MUTED,
  });
}

export function addPage(ctx: Ctx): PDFPage {
  const page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  drawFooter(ctx, page);
  return page;
}

/**
 * Draws wrapped text from the cursor downwards, breaking onto fresh pages as
 * needed. Returns nothing; the cursor is advanced in place.
 */
export function drawWrapped(
  ctx: Ctx,
  cur: Cursor,
  text: string,
  options: { font: PDFFont; size: number; color: ReturnType<typeof rgb>; leading: number },
): void {
  const lines = wrapText(options.font, sanitise(ctx, text), options.size, CONTENT_W);
  for (const line of lines) {
    if (cur.y - options.leading < MIN_Y) {
      cur.page = addPage(ctx);
      cur.y = PAGE_H - MARGIN;
    }
    cur.y -= options.leading;
    if (line) {
      cur.page.drawText(line, {
        x: MARGIN,
        y: cur.y,
        size: options.size,
        font: options.font,
        color: options.color,
      });
    }
  }
}
