import type { ImportedTranscript } from "../types";
import { TranscriptImportError } from "../types";
import { importManualTranscript } from "./manual";

interface FileInput {
  buffer: ArrayBuffer | Buffer;
  filename: string;
  mimeType?: string;
}

/**
 * Import a transcript from an uploaded file.
 *
 * Supported formats:
 *  - `.txt` / `text/plain` — decoded as UTF-8, then treated like a manual paste.
 *
 * Not-yet-supported formats (PDF, DOCX):
 *  - These throw a clear `TranscriptImportError("unsupported_format", …)`.
 *    TODO: add server-side PDF/DOCX text extraction (needs a parser dependency
 *    the orchestrator must approve).
 *
 * Unknown formats throw a rejection with a descriptive message.
 */
export async function importFileTranscript(
  file: FileInput,
): Promise<ImportedTranscript> {
  const ext = getExtension(file.filename);
  const mime = file.mimeType?.toLowerCase() ?? "";

  // ── Plain text ────────────────────────────────────────────────────────────
  if (ext === "txt" || mime === "text/plain") {
    const text = decodeUTF8(file.buffer);
    // Delegate to the manual provider so normalisation is consistent.
    const result = importManualTranscript(text);
    return {
      ...result,
      source: "file",
      sourceRef: file.filename,
    };
  }

  // ── PDF ───────────────────────────────────────────────────────────────────
  if (
    ext === "pdf" ||
    mime === "application/pdf"
  ) {
    // TODO: add server-side PDF/DOCX text extraction (needs a parser dependency
    // the orchestrator must approve).
    throw new TranscriptImportError(
      "unsupported_format",
      "PDF import isn't supported yet — paste the transcript text, or import from Notion.",
    );
  }

  // ── DOCX ─────────────────────────────────────────────────────────────────
  if (
    ext === "docx" ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    // TODO: add server-side PDF/DOCX text extraction (needs a parser dependency
    // the orchestrator must approve).
    throw new TranscriptImportError(
      "unsupported_format",
      "DOCX import isn't supported yet — paste the transcript text, or import from Notion.",
    );
  }

  // ── Unknown ───────────────────────────────────────────────────────────────
  throw new TranscriptImportError(
    "unsupported_format",
    `The file "${file.filename}" has an unsupported format (${mime || ext || "unknown"}). ` +
      "Only plain-text (.txt) files are accepted at the moment.",
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot !== -1 ? filename.slice(dot + 1).toLowerCase() : "";
}

function decodeUTF8(buffer: ArrayBuffer | Buffer): string {
  // Node.js Buffer is a subclass of Uint8Array; TextDecoder handles both.
  const bytes =
    buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    );
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}
