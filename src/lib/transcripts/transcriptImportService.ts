/**
 * Transcript import orchestrator.
 *
 * This is SERVER-ONLY.  Do not import from a client component — it reads
 * process.env.NOTION_API_KEY and may call the Notion API.
 */

import type { ImportedTranscript, TranscriptSource } from "./types";
import { TranscriptImportError } from "./types";
import { importManualTranscript } from "./providers/manual";
import { importFileTranscript } from "./providers/file";
import { importNotionTranscript } from "./providers/notion";

interface FileInput {
  buffer: ArrayBuffer | Buffer;
  filename: string;
  mimeType?: string;
}

interface ImportInput {
  source: TranscriptSource;
  /** Required when source === "manual". */
  raw?: string;
  /** Required when source === "file". */
  file?: FileInput;
  /** Required when source === "notion". Page URL or raw page id. */
  notionUrlOrId?: string;
}

/**
 * Dispatch an import request to the appropriate provider.
 *
 * Throws `TranscriptImportError` on any import failure; never throws a raw
 * provider error (all errors are wrapped before bubbling up from here).
 */
export async function importTranscript(
  input: ImportInput,
): Promise<ImportedTranscript> {
  switch (input.source) {
    case "manual": {
      if (typeof input.raw !== "string") {
        throw new TranscriptImportError(
          "empty",
          "No text was provided for a manual transcript import.",
        );
      }
      return importManualTranscript(input.raw);
    }

    case "file": {
      if (!input.file) {
        throw new TranscriptImportError(
          "empty",
          "No file was provided for a file transcript import.",
        );
      }
      return importFileTranscript(input.file);
    }

    case "notion": {
      if (typeof input.notionUrlOrId !== "string" || !input.notionUrlOrId.trim()) {
        throw new TranscriptImportError(
          "not_found",
          "No Notion URL or page ID was provided.",
        );
      }
      return importNotionTranscript(input.notionUrlOrId);
    }

    default: {
      // TypeScript exhaustiveness guard — should never be reached at runtime.
      const _exhaustive: never = input.source;
      throw new TranscriptImportError(
        "unsupported_format",
        `Unknown transcript source: "${_exhaustive as string}".`,
      );
    }
  }
}

/**
 * Returns true if the server has a Notion API key configured.
 * Useful for conditionally showing the Notion import option in the UI (the
 * value must be fetched server-side and passed to the client as a prop or
 * server-rendered indicator — never expose the key itself).
 */
export function isNotionConfigured(): boolean {
  return typeof process.env.NOTION_API_KEY === "string" &&
    process.env.NOTION_API_KEY.trim().length > 0;
}
