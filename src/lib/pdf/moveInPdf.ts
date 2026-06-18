// Move-In Record PDF generator (pdf-lib + sharp). Server-only.
//
// HONESTY CONTRACT (Sprint 4 hard rule): the only timestamp Accqui vouches
// for is the moment a photo reached our servers (`receivedAt` = the row's
// created_at). EXIF capture time is shown ONLY with the label "Device
// reports taken …" — it comes from the tenant's device and we cannot check
// it. No string in this file may claim more than that.
//
// MEMORY DISCIPLINE: photos are fetched and re-encoded strictly one at a
// time — never Promise.all over sharp jobs. Each original is released after
// re-encoding; only the ~hundreds-of-KB JPEGs live inside the document.
//
// FAILURE DISCIPLINE: a single bad photo must not sink the export. Fetch or
// decode failures become a visible placeholder tile that says, truthfully,
// that the photo is online but not in this PDF. Whole-document failures
// throw, and the route turns that into a JSON 500 — never a partial PDF.
//
// Generic page/text machinery lives in ./primitives (shared with the
// application-export generator); this file owns only the photo-specific work.

import { PDFDocument, PDFPage, StandardFonts } from "pdf-lib";
import { legalLine } from "@/lib/legal";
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
  DATE_TIME_FMT,
  formatDate,
  formatDateTime,
  sanitise,
  wrapText,
  addPage,
  drawWrapped,
  type Ctx,
  type Cursor,
} from "./primitives";

// sharp 0.35's package.json "exports" map has no "types" entry, so this
// project's bundler-mode resolution cannot see its declarations. Typing the
// narrow surface this module uses keeps the checker honest without touching
// package.json or tsconfig; the expect-error self-expires if sharp ships
// resolvable types.
// @ts-expect-error -- sharp 0.35 ships no bundler-resolvable declarations
import sharpUntyped from "sharp";

interface SharpPipeline {
  rotate(): SharpPipeline;
  resize(options: {
    width: number;
    height: number;
    fit: "inside";
    withoutEnlargement: boolean;
  }): SharpPipeline;
  jpeg(options: { quality: number }): SharpPipeline;
  toBuffer(options: {
    resolveWithObject: true;
  }): Promise<{ data: Uint8Array; info: { width: number; height: number } }>;
}

const sharp = sharpUntyped as (input: Uint8Array) => SharpPipeline;

// ── Input shapes (route maps DB rows into these) ───────────────────────────

export interface MoveInPdfPhoto {
  /** Path inside the move-in-photos bucket. */
  storagePath: string;
  /** Stored MIME type, used to pick an honest placeholder for HEIC. */
  mime: string | null;
  /** Server receipt time (the row's created_at) — the time Accqui vouches for. */
  receivedAt: string;
  /** Device-reported capture time from EXIF; shown labelled as such. */
  exifTakenAt: string | null;
}

export interface MoveInPdfRoom {
  name: string;
  notes: string | null;
  photos: MoveInPdfPhoto[];
}

export interface MoveInPdfInput {
  recordId: string;
  addressLine: string;
  city: string | null;
  postcode: string | null;
  /** Date-only string (YYYY-MM-DD) or null. */
  moveInDate: string | null;
  /** Record created_at (ISO). */
  createdAt: string;
  /** The moment this export was generated — supplied by the route handler. */
  exportedAt: Date;
  rooms: MoveInPdfRoom[];
  /** Photos beyond the export cap, left out of this PDF (still online). */
  omittedPhotoCount: number;
}

/** Fetches the original photo bytes; resolves null when unavailable. */
export type FetchPhotoBytes = (storagePath: string) => Promise<Uint8Array | null>;

// ── Photo-grid layout (specific to this document) ──────────────────────────

const GRID_GUTTER = 16;
const CELL_W = (CONTENT_W - GRID_GUTTER) / 2;
const IMG_MAX_H = 168;
const ROW_H = IMG_MAX_H + 30; // image + caption block
const ROW_GAP = 16;

// Device-reported (EXIF) times: offset-less EXIF was stored as-if-UTC, so
// UTC rendering reproduces the device's original wall-clock digits — but we
// must not stamp "UTC" on a time the device never zoned.
function formatDeviceDateTime(iso: string | Date): string {
  return DATE_TIME_FMT.format(typeof iso === "string" ? new Date(iso) : iso);
}

// ── Photo processing (sequential; one sharp job at a time) ─────────────────

type ProcessedPhoto =
  | { kind: "image"; jpeg: Uint8Array; width: number; height: number }
  | { kind: "placeholder"; message: string };

function isHeic(mime: string | null): boolean {
  return /hei[cf]/i.test(mime ?? "");
}

async function processPhoto(
  photo: MoveInPdfPhoto,
  fetchPhotoBytes: FetchPhotoBytes,
): Promise<ProcessedPhoto> {
  let bytes: Uint8Array | null = null;
  try {
    bytes = await fetchPhotoBytes(photo.storagePath);
  } catch (err) {
    console.error("[moveInPdf] photo fetch threw:", photo.storagePath, err);
  }
  if (!bytes) {
    return {
      kind: "placeholder",
      message:
        "This photo couldn't be fetched for this export. It is still in your record online.",
    };
  }
  try {
    // Re-encode: EXIF orientation applied, long edge capped at 1600px,
    // JPEG quality 78. Keeps the document small and strips originals.
    const { data, info } = await sharp(bytes)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer({ resolveWithObject: true });
    return { kind: "image", jpeg: new Uint8Array(data), width: info.width, height: info.height };
  } catch (err) {
    console.error("[moveInPdf] photo re-encode failed:", photo.storagePath, err);
    // Most likely cause: HEIC on a sharp build without an HEVC decoder.
    // Say what we know, never pretend.
    return {
      kind: "placeholder",
      message: isHeic(photo.mime)
        ? "HEIC photo: view online"
        : "This photo couldn't be converted for PDF. It is still in your record online.",
    };
  }
}

// ── Sections ───────────────────────────────────────────────────────────────

function drawCover(ctx: Ctx, input: MoveInPdfInput): void {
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
  page.drawText("Move-In Record", { x: MARGIN, y, size: 24, font: ctx.bold, color: INK });

  y -= 22;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 0.75,
    color: HAIRLINE,
  });

  const detail = (label: string, value: string) => {
    y -= 26;
    page.drawText(label, { x: MARGIN, y, size: 9, font: ctx.regular, color: MUTED });
    const lines = wrapText(ctx.regular, sanitise(ctx, value), 12, CONTENT_W);
    for (const line of lines) {
      y -= 16;
      page.drawText(line, { x: MARGIN, y, size: 12, font: ctx.regular, color: INK });
    }
  };

  const addressParts = [input.addressLine, input.city, input.postcode].filter(
    (p): p is string => Boolean(p && p.trim()),
  );
  detail("Address", addressParts.join(", "));
  if (input.moveInDate) detail("Move-in date", formatDate(input.moveInDate));
  detail("Record created", formatDate(input.createdAt));
  detail("Exported", formatDateTime(input.exportedAt));

  // The honesty frame, stated once, plainly.
  y -= 30;
  const frame =
    "Each photo in this document shows the time it reached Accqui's servers. " +
    "Where the photo file carries a capture time reported by your device, that is shown too, labelled as such.";
  for (const line of wrapText(ctx.regular, frame, 10, CONTENT_W)) {
    y -= 14;
    page.drawText(line, { x: MARGIN, y, size: 10, font: ctx.regular, color: MUTED });
  }

  if (input.rooms.length === 0) {
    y -= 28;
    page.drawText("This record doesn't have any rooms or photos yet.", {
      x: MARGIN,
      y,
      size: 10,
      font: ctx.regular,
      color: INK,
    });
  }

  page.drawText(`Record ID: ${input.recordId}`, {
    x: MARGIN,
    y: 78,
    size: 8,
    font: ctx.regular,
    color: MUTED,
  });
}

function drawCapNotice(ctx: Ctx, input: MoveInPdfInput): void {
  const includedCount = input.rooms.reduce((n, room) => n + room.photos.length, 0);
  const totalCount = includedCount + input.omittedPhotoCount;
  const page = addPage(ctx);
  let y = PAGE_H - 96;

  page.drawText("About this export", { x: MARGIN, y, size: 15, font: ctx.bold, color: INK });

  const body = [
    "This export includes the first 60 photos; the full set stays in your record online.",
    `Your record holds ${totalCount} photos. The ${includedCount} included here are the earliest to reach us; the remaining ${input.omittedPhotoCount} are online.`,
  ];
  for (const sentence of body) {
    y -= 10;
    for (const line of wrapText(ctx.regular, sentence, 10.5, CONTENT_W)) {
      y -= 15;
      page.drawText(line, { x: MARGIN, y, size: 10.5, font: ctx.regular, color: INK });
    }
  }
}

function drawRoomHeader(ctx: Ctx, cur: Cursor, room: MoveInPdfRoom, continued: boolean): void {
  const title = continued ? `${room.name} (continued)` : room.name;
  drawWrapped(ctx, cur, title, { font: ctx.bold, size: 15, color: INK, leading: 20 });
  if (!continued) {
    const count = room.photos.length;
    const label = count === 1 ? "1 photo" : `${count} photos`;
    drawWrapped(ctx, cur, label, { font: ctx.regular, size: 9, color: MUTED, leading: 14 });
    if (room.notes && room.notes.trim()) {
      cur.y -= 6;
      drawWrapped(ctx, cur, room.notes.trim(), {
        font: ctx.regular,
        size: 10,
        color: INK,
        leading: 14,
      });
    }
  }
  cur.y -= 12;
}

function drawPlaceholderTile(ctx: Ctx, page: PDFPage, x: number, top: number, message: string): void {
  page.drawRectangle({
    x,
    y: top - IMG_MAX_H,
    width: CELL_W,
    height: IMG_MAX_H,
    color: TILE_FILL,
    borderColor: HAIRLINE,
    borderWidth: 0.75,
  });
  const size = 9;
  const lines = wrapText(ctx.regular, sanitise(ctx, message), size, CELL_W - 24);
  const blockH = lines.length * 13;
  let textY = top - IMG_MAX_H / 2 + blockH / 2 - 9;
  for (const line of lines) {
    const w = ctx.regular.widthOfTextAtSize(line, size);
    page.drawText(line, {
      x: x + (CELL_W - w) / 2,
      y: textY,
      size,
      font: ctx.regular,
      color: MUTED,
    });
    textY -= 13;
  }
}

async function drawPhotoCell(
  ctx: Ctx,
  page: PDFPage,
  x: number,
  top: number,
  photo: MoveInPdfPhoto,
  processed: ProcessedPhoto,
): Promise<void> {
  if (processed.kind === "image") {
    const embedded = await ctx.doc.embedJpg(processed.jpeg);
    const scale = Math.min(CELL_W / processed.width, IMG_MAX_H / processed.height, 1);
    const w = processed.width * scale;
    const h = processed.height * scale;
    const imgX = x + (CELL_W - w) / 2;
    const imgY = top - IMG_MAX_H + (IMG_MAX_H - h); // top-aligned within the slot
    page.drawImage(embedded, { x: imgX, y: imgY, width: w, height: h });
    page.drawRectangle({
      x: imgX,
      y: imgY,
      width: w,
      height: h,
      borderColor: HAIRLINE,
      borderWidth: 0.5,
    });
  } else {
    drawPlaceholderTile(ctx, page, x, top, processed.message);
  }

  let captionY = top - IMG_MAX_H - 13;
  page.drawText(`Received ${formatDateTime(photo.receivedAt)}`, {
    x,
    y: captionY,
    size: 8,
    font: ctx.regular,
    color: INK,
  });
  if (photo.exifTakenAt) {
    captionY -= 11;
    page.drawText(`Device reports taken ${formatDeviceDateTime(photo.exifTakenAt)}`, {
      x,
      y: captionY,
      size: 8,
      font: ctx.regular,
      color: MUTED,
    });
  }
}

async function drawRoom(
  ctx: Ctx,
  room: MoveInPdfRoom,
  fetchPhotoBytes: FetchPhotoBytes,
): Promise<void> {
  // Each room starts on a fresh page — boring and predictable.
  const cur: Cursor = { page: addPage(ctx), y: PAGE_H - MARGIN };
  drawRoomHeader(ctx, cur, room, false);

  if (room.photos.length === 0) {
    drawWrapped(ctx, cur, "No photos in this room.", {
      font: ctx.regular,
      size: 10,
      color: MUTED,
      leading: 14,
    });
    return;
  }

  // Two photos per row, processed strictly one at a time.
  for (let i = 0; i < room.photos.length; i += 2) {
    if (cur.y - ROW_H < MIN_Y) {
      cur.page = addPage(ctx);
      cur.y = PAGE_H - MARGIN;
      drawRoomHeader(ctx, cur, room, true);
    }
    const top = cur.y;
    const rowPhotos = room.photos.slice(i, i + 2);
    for (let col = 0; col < rowPhotos.length; col += 1) {
      const photo = rowPhotos[col];
      const processed = await processPhoto(photo, fetchPhotoBytes);
      const x = MARGIN + col * (CELL_W + GRID_GUTTER);
      await drawPhotoCell(ctx, cur.page, x, top, photo, processed);
    }
    cur.y -= ROW_H + ROW_GAP;
  }
}

// ── Entry point ────────────────────────────────────────────────────────────

/**
 * Builds the full Move-In Record PDF in memory and returns its bytes.
 * Throws on document-level failure — the caller must turn that into an
 * honest JSON error and must NOT send a partial body.
 */
export async function generateMoveInPdf(
  input: MoveInPdfInput,
  fetchPhotoBytes: FetchPhotoBytes,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Move-In Record");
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
    footerLine1: `Generated by Accqui · ${formatDate(input.exportedAt)} · Timestamps show when each photo reached Accqui's servers.`,
    footerLine2: legalLine(),
  };

  drawCover(ctx, input);
  if (input.omittedPhotoCount > 0) {
    drawCapNotice(ctx, input);
  }
  for (const room of input.rooms) {
    await drawRoom(ctx, room, fetchPhotoBytes);
  }

  return doc.save();
}
