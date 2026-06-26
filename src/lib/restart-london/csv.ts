// Pure CSV parser for the Restart London invite import. NO database access,
// NO side effects — give it raw file text, get back normalised recipients plus
// a summary. Everything the import route and admin UI need to reason about the
// upload (how many parsed, deduped, corrected, invalid) is derived here so the
// DB layer can stay a thin writer.
//
// We hand-roll an RFC 4180 reader (quoted fields, embedded commas/newlines,
// doubled "" escapes, stray CRs, leading UTF-8 BOM) rather than add a runtime
// dependency — package.json carries no papaparse/csv-parse and the format we
// ingest is small and well understood.

export type ParsedRecipient = {
  email: string;
  fullName: string;
  firstName: string;
  role: string;
  status: string;
  emailValid: boolean;
  emailCorrected: boolean;
};

export type ParseSummary = {
  parsed: number;
  deduped: number;
  corrected: number;
  invalid: number;
};

/** Header names we read by, matched case-insensitively after trimming. */
const HEADER_FULL_NAME = "full name";
const HEADER_EMAIL = "email address";
const HEADER_ROLE = "internship role";
const HEADER_STATUS = "interview/result";

/**
 * Common mistyped email domains -> the domain the sender clearly meant. Applied
 * only to the part after the LAST "@". Keep keys lowercased; the lookup runs on
 * the already-lowercased domain.
 */
const DOMAIN_CORRECTIONS: Record<string, string> = {
  "gmail.con": "gmail.com",
  "gnail.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gm.ail.com": "gmail.com",
  "gmaip.com": "gmail.com",
  "gmial.com": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.comm": "gmail.com",
  "yahoo.con": "yahoo.com",
  "hotmail.con": "hotmail.com",
  "hotmial.com": "hotmail.com",
  "outlook.con": "outlook.com",
};

/** A pragmatic "looks like a real address" check: local@domain.tld, TLD 2+
 *  letters, no whitespace. Run AFTER trim/lowercase/correction. */
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)*\.[a-z]{2,}$/;

/**
 * RFC 4180 field reader. Splits the whole text into rows of string cells,
 * honouring quoted fields (which may contain commas and newlines), the doubled
 * `""` in-quote escape, and both CRLF and bare-LF line endings. A trailing
 * newline does not yield a phantom empty row.
 */
function parseRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let sawAny = false; // any char on the current logical row?

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
    sawAny = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++; // consume the escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      sawAny = true;
    } else if (ch === ",") {
      pushField();
      sawAny = true;
    } else if (ch === "\n") {
      pushRow();
    } else if (ch === "\r") {
      // Swallow CR; a following \n triggers the row break, a lone CR is ignored.
      if (text[i + 1] !== "\n") pushRow();
    } else {
      field += ch;
      sawAny = true;
    }
  }

  // Flush the final field/row when the file does not end in a newline. A pure
  // trailing newline leaves field empty and sawAny false -> no phantom row.
  if (field.length > 0 || row.length > 0 || sawAny) {
    pushRow();
  }

  return rows;
}

/** Title-case a single name token. Capitalises the first letter AND any letter
 *  after an apostrophe or hyphen, so compound names keep their internal capitals:
 *  JOHN -> John, anne-marie -> Anne-Marie, o'brien -> O'Brien. */
function titleCaseToken(token: string): string {
  if (!token) return "";
  return token
    .toLowerCase()
    .replace(/(^|['’-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/**
 * First whitespace-delimited token of the full name, Title-Cased. Falls back to
 * "there" when there is no usable name (matches the in-app follow-up default).
 *
 * Leading/trailing punctuation is trimmed off the token so a "Surname, First"
 * style name ("Smith, John") yields a clean greeting ("Smith") rather than
 * carrying the comma into the email ("Smith,").
 */
function deriveFirstName(fullName: string): string {
  const rawToken = fullName.trim().split(/\s+/)[0] ?? "";
  // Strip surrounding punctuation (commas, periods, quotes, etc.) but keep
  // intra-name marks like apostrophes/hyphens (O'Brien, Anne-Marie).
  const token = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const cased = titleCaseToken(token);
  return cased || "there";
}

/**
 * Normalise + typo-correct one raw email. Returns the cleaned address, whether
 * a correction was applied, and whether it validates after correction. An empty
 * input is simply invalid (never "corrected").
 */
function normaliseEmail(raw: string): {
  email: string;
  corrected: boolean;
  valid: boolean;
} {
  const lower = raw.trim().toLowerCase();
  if (!lower) return { email: "", corrected: false, valid: false };

  const at = lower.lastIndexOf("@");
  let email = lower;
  let corrected = false;

  if (at > 0) {
    const local = lower.slice(0, at);
    const domain = lower.slice(at + 1);
    const fixed = DOMAIN_CORRECTIONS[domain];
    if (fixed && fixed !== domain) {
      email = `${local}@${fixed}`;
      corrected = true;
    }
  }

  return { email, corrected, valid: EMAIL_RE.test(email) };
}

/** Build a header-name -> column-index map (case-insensitive, trimmed). */
function indexHeaders(header: string[]): Map<string, number> {
  const map = new Map<string, number>();
  header.forEach((h, i) => {
    const key = h.replace(/^\uFEFF/, "").trim().toLowerCase();
    if (key && !map.has(key)) map.set(key, i);
  });
  return map;
}

/**
 * Parse Restart London CSV text into normalised recipients + a summary.
 *
 * Columns are read by HEADER NAME (case-insensitive), so column order does not
 * matter. Emails are trimmed, lowercased, and typo-corrected; rows are deduped
 * by the corrected lowercased email (first occurrence wins). The summary counts
 * are taken over the RETAINED (post-dedupe) set, except `parsed` (all data
 * rows read) and `deduped` (rows dropped as duplicates).
 */
export function parseRestartLondonCsv(text: string): {
  recipients: ParsedRecipient[];
  summary: ParseSummary;
} {
  // Strip a leading UTF-8 BOM so the first header is not "\uFEFFFull Name".
  const clean = text.replace(/^\uFEFF/, "");
  const rows = parseRows(clean);

  if (rows.length === 0) {
    return { recipients: [], summary: { parsed: 0, deduped: 0, corrected: 0, invalid: 0 } };
  }

  const headers = indexHeaders(rows[0]);
  const colFullName = headers.get(HEADER_FULL_NAME);
  const colEmail = headers.get(HEADER_EMAIL);
  const colRole = headers.get(HEADER_ROLE);
  const colStatus = headers.get(HEADER_STATUS);

  const cell = (r: string[], idx: number | undefined): string =>
    idx === undefined ? "" : (r[idx] ?? "").trim();

  const seen = new Set<string>();
  const recipients: ParsedRecipient[] = [];
  let parsed = 0;
  let deduped = 0;
  let corrected = 0;
  let invalid = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    // Skip wholly blank lines (e.g. a trailing separator row) — they are not
    // data and should not inflate `parsed`.
    const isBlank = r.every((c) => c.trim() === "");
    if (isBlank) continue;

    parsed++;

    const fullName = cell(r, colFullName);
    const rawEmail = cell(r, colEmail);
    const role = cell(r, colRole);
    const status = cell(r, colStatus);

    const { email, corrected: wasCorrected, valid } = normaliseEmail(rawEmail);

    // Dedupe by the corrected lowercased email (first wins). Rows with no email
    // can't be keyed, so each empty-email row is kept as its own invalid entry
    // rather than collapsing every blank into one.
    if (email) {
      if (seen.has(email)) {
        deduped++;
        continue;
      }
      seen.add(email);
    }

    if (wasCorrected) corrected++;
    if (!valid) invalid++;

    recipients.push({
      email,
      fullName,
      firstName: deriveFirstName(fullName),
      role,
      status,
      emailValid: valid,
      emailCorrected: wasCorrected,
    });
  }

  return {
    recipients,
    summary: { parsed, deduped, corrected, invalid },
  };
}
