/**
 * Core types for the transcript import service.
 *
 * TranscriptSource maps onto the `transcript_source` column in the `interviews`
 * table (manual_paste → "manual", file_upload → "file", notion → "notion").
 * The DB column also has "meeting_integration" for future use.
 */

export type TranscriptSource = "manual" | "file" | "notion";

export interface ImportedTranscript {
  /** The cleaned, extracted plain text of the transcript. */
  text: string;
  /** Where the transcript came from. */
  source: TranscriptSource;
  /**
   * An opaque reference to the origin — e.g. the Notion page id,
   * or the uploaded filename. Omitted for manual paste.
   */
  sourceRef?: string;
  /** Approximate word count (split on whitespace). */
  wordCount: number;
}

/**
 * Thrown by any import provider when the import cannot be completed.
 *
 * Recognised codes:
 *  - "not_configured"   — required env var / integration not set up
 *  - "unsupported_format" — file type not supported
 *  - "empty"            — source contained no extractable text
 *  - "fetch_failed"     — network / API error fetching the resource
 *  - "not_found"        — resource does not exist or is not accessible
 */
export class TranscriptImportError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "TranscriptImportError";
    this.code = code;
    // Restore the prototype chain (needed when targeting ES5/ES2017 with TS).
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
