/**
 * Notion transcript import provider — SERVER-ONLY.
 *
 * IMPORTANT: The Notion page (or its parent database / workspace) must be
 * shared with the internal Notion integration that owns NOTION_API_KEY.
 * If it isn't, the Notion API returns a 404 / object_not_found error, even
 * though the page exists.  Share the page via "Connections → Add connection"
 * in the Notion UI, selecting the integration you created in the Notion
 * developer portal.
 *
 * Env vars (server-only, never expose to a client component):
 *   NOTION_API_KEY — the integration's internal secret token.
 */

import { Client, APIResponseError, APIErrorCode, isNotionClientError } from "@notionhq/client";
import type {
  BlockObjectResponse,
  PartialBlockObjectResponse,
  RichTextItemResponse,
} from "@notionhq/client/build/src/api-endpoints";
import type { ImportedTranscript } from "../types";
import { TranscriptImportError } from "../types";

// ── Page-id extraction ────────────────────────────────────────────────────────

/**
 * Accepts a full notion.so URL or a raw UUID (with or without hyphens) and
 * returns the canonical 32-hex page id (no hyphens), or `null` if unparseable.
 *
 * Examples that work:
 *   https://www.notion.so/MyPage-1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d
 *   https://www.notion.so/myworkspace/1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d
 *   1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d
 *   1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d
 */
export function extractNotionPageId(urlOrId: string): string | null {
  const raw = urlOrId.trim();

  // Match a 32-hex segment (optionally dash-separated as a UUID).
  // Notion page IDs appear at the end of the URL path, often after a slug and dash.
  const hexPattern = /([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  let candidate: string | null = null;

  try {
    // Try as URL first — look in pathname.
    const url = new URL(raw);
    const pathSegments = url.pathname.split("/").filter(Boolean);
    // Walk segments from the end; the page id is usually the last one,
    // possibly with a slug prefix separated by a hyphen.
    for (let i = pathSegments.length - 1; i >= 0; i--) {
      const segment = pathSegments[i];
      const match = segment.match(hexPattern);
      if (match) {
        candidate = match[1];
        break;
      }
    }
  } catch {
    // Not a URL — treat as a raw id.
    const match = raw.match(hexPattern);
    if (match) candidate = match[1];
  }

  if (!candidate) return null;

  // Normalise: strip hyphens → 32-char hex string.
  return candidate.replace(/-/g, "");
}

// ── Main import function ──────────────────────────────────────────────────────

/**
 * Import a transcript from a Notion page by URL or page id.
 *
 * Reads `process.env.NOTION_API_KEY`. Fetches all blocks (paginating) and
 * recurses into nested blocks up to depth 3.  Extracts plain text from the
 * rich_text arrays of all supported block types and joins them into a single
 * string.
 */
export async function importNotionTranscript(
  urlOrId: string,
): Promise<ImportedTranscript> {
  // ── Config guard ──────────────────────────────────────────────────────────
  const apiKey = process.env.NOTION_API_KEY;
  if (!apiKey) {
    throw new TranscriptImportError(
      "not_configured",
      "Notion import isn't configured. Add NOTION_API_KEY to your server environment.",
    );
  }

  // ── Resolve page id ───────────────────────────────────────────────────────
  const pageId = extractNotionPageId(urlOrId);
  if (!pageId) {
    throw new TranscriptImportError(
      "not_found",
      "The Notion URL or ID doesn't look valid. " +
        "Please paste a full notion.so URL or a 32-character page ID.",
    );
  }

  const notion = new Client({ auth: apiKey });

  // ── Fetch blocks ──────────────────────────────────────────────────────────
  const ctx: ExtractContext = { sawAiMeetingBlock: false };
  let lines: string[];
  try {
    lines = await fetchBlockLines(notion, pageId, 0, ctx);
  } catch (err) {
    // Re-throw our own errors as-is.
    if (err instanceof TranscriptImportError) throw err;

    // Translate Notion SDK errors into friendly messages.
    if (isNotionClientError(err)) {
      if (APIResponseError.isAPIResponseError(err)) {
        if (
          err.code === APIErrorCode.ObjectNotFound ||
          err.code === APIErrorCode.RestrictedResource
        ) {
          throw new TranscriptImportError(
            "not_found",
            "The Notion page wasn't found or isn't accessible. " +
              "Make sure the page is shared with the integration that owns your NOTION_API_KEY.",
          );
        }
        if (err.code === APIErrorCode.Unauthorized) {
          throw new TranscriptImportError(
            "not_configured",
            "The Notion API key is invalid or has been revoked. " +
              "Please check NOTION_API_KEY.",
          );
        }
        if (err.code === APIErrorCode.RateLimited) {
          throw new TranscriptImportError(
            "fetch_failed",
            "The Notion API rate limit was reached. Please try again in a moment.",
          );
        }
      }
      throw new TranscriptImportError(
        "fetch_failed",
        "Could not fetch the Notion page. Please try again, or paste the transcript text manually.",
      );
    }

    // Unknown / non-Notion error.
    throw new TranscriptImportError(
      "fetch_failed",
      "An unexpected error occurred whilst fetching the Notion page.",
    );
  }

  // ── Validate ──────────────────────────────────────────────────────────────
  const text = lines.join("\n").trim();
  if (!text) {
    if (ctx.sawAiMeetingBlock) {
      // Notion's public API does NOT expose AI Meeting Notes transcript content
      // (only the "Meeting <date>" title) — verified against a live page. Guide
      // the admin to the reliable paste path rather than importing nothing.
      throw new TranscriptImportError(
        "empty",
        "This looks like a Notion AI Meeting Notes page. Notion doesn't make the AI " +
          "transcript available through its API, so it can't be pulled in automatically. " +
          "In Notion, open the transcript, select all of it and copy, then paste it into " +
          "the transcript box above.",
      );
    }
    throw new TranscriptImportError(
      "empty",
      "The Notion page appears to be empty or contains no readable text.",
    );
  }

  const wordCount = text.split(/\s+/).filter(Boolean).length;

  return {
    text,
    source: "notion",
    sourceRef: pageId,
    wordCount,
  };
}

// ── Block fetching helpers ────────────────────────────────────────────────────

/** Maximum recursion depth when fetching child blocks. */
const MAX_DEPTH = 3;

/** Mutable context threaded through extraction to flag special blocks. */
interface ExtractContext {
  sawAiMeetingBlock: boolean;
}

/**
 * Fetch all block children for a given block/page id and return an array of
 * text lines.  Recurses into child blocks up to `MAX_DEPTH`.
 */
async function fetchBlockLines(
  notion: Client,
  blockId: string,
  depth: number,
  ctx: ExtractContext,
): Promise<string[]> {
  if (depth > MAX_DEPTH) return [];

  const lines: string[] = [];
  let cursor: string | undefined = undefined;

  do {
    const response = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });

    for (const block of response.results) {
      const extracted = extractLineFromBlock(block, ctx);
      if (extracted !== null) lines.push(extracted);

      // Recurse into blocks that have children.
      if (isFullBlock(block) && block.has_children) {
        const childLines = await fetchBlockLines(notion, block.id, depth + 1, ctx);
        lines.push(...childLines);
      }
    }

    cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
  } while (cursor !== undefined);

  return lines;
}

/**
 * Extract a plain-text line from a single block.
 *
 * Returns `null` for structural blocks (divider, column_list, etc.) that carry
 * no text themselves — their children will be handled by the recursion.
 */
function extractLineFromBlock(
  block: BlockObjectResponse | PartialBlockObjectResponse,
  ctx: ExtractContext,
): string | null {
  if (!isFullBlock(block)) return null;

  const type = block.type;

  // ── Block types with known rich_text fields ───────────────────────────────
  switch (type) {
    case "paragraph":
      return richTextToString(block.paragraph.rich_text);

    case "heading_1":
      return richTextToString(block.heading_1.rich_text);

    case "heading_2":
      return richTextToString(block.heading_2.rich_text);

    case "heading_3":
      return richTextToString(block.heading_3.rich_text);

    case "bulleted_list_item":
      return prefixed("- ", richTextToString(block.bulleted_list_item.rich_text));

    case "numbered_list_item":
      return prefixed("- ", richTextToString(block.numbered_list_item.rich_text));

    case "to_do":
      return prefixed("- ", richTextToString(block.to_do.rich_text));

    case "toggle":
      return richTextToString(block.toggle.rich_text);

    case "quote":
      return richTextToString(block.quote.rich_text);

    case "callout":
      return richTextToString(block.callout.rich_text);

    // ── AI Meeting Notes blocks ───────────────────────────────────────────────
    // `meeting_notes` / `transcription` expose ONLY their title (e.g.
    // "Meeting <date>") through the public API — NOT the spoken transcript,
    // which Notion does not serialise to the API (verified against a live page).
    // So we don't emit the title as transcript text; we just flag that we saw
    // one, so the caller can tell the admin to copy & paste instead.
    case "meeting_notes":
      ctx.sawAiMeetingBlock = true;
      return null;

    case "transcription":
      ctx.sawAiMeetingBlock = true;
      return null;

    // ── Types where there's no usable inline text (children handled separately)
    case "divider":
    case "image":
    case "video":
    case "file":
    case "pdf":
    case "bookmark":
    case "embed":
    case "link_preview":
    case "table":
    case "table_row":
    case "column_list":
    case "column":
    case "breadcrumb":
    case "table_of_contents":
    case "child_page":
    case "child_database":
    case "synced_block":
    case "template":
    case "link_to_page":
    case "unsupported":
      return null;

    default: {
      /**
       * Defensive fallback for block types not yet in the SDK union — e.g. any
       * future `transcript` or `audio` block types that Notion may add.
       * The `any` cast is deliberate: the SDK's block union is large and does
       * not cover custom / beta types; `(block as any)[block.type]?.rich_text`
       * is the only safe way to probe an unknown block shape without a compile
       * error.  We immediately validate the result before using it.
       */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const maybeRichText = (block as any)[type]?.rich_text as
        | RichTextItemResponse[]
        | undefined;
      if (Array.isArray(maybeRichText) && maybeRichText.length > 0) {
        return richTextToString(maybeRichText);
      }
      return null;
    }
  }
}

// ── Utility helpers ───────────────────────────────────────────────────────────

/** True if the block is a full (non-partial) block with a `type` field. */
function isFullBlock(
  block: BlockObjectResponse | PartialBlockObjectResponse,
): block is BlockObjectResponse {
  return "type" in block;
}

/** Concatenate all plain_text values from a rich_text array. */
function richTextToString(richText: RichTextItemResponse[]): string {
  return richText.map((rt) => rt.plain_text).join("");
}

/**
 * Return `prefix + text` if text is non-empty; otherwise return the text as-is.
 * This avoids emitting a bare "- " line for empty list items.
 */
function prefixed(prefix: string, text: string): string {
  return text.length > 0 ? `${prefix}${text}` : text;
}
