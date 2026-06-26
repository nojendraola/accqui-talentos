// Database layer for Restart London invite recipients. Reads/writes the
// `restart_london_recipients` table via the service-role client. Pure parsing
// lives in ./csv; this module only persists and queries.
//
// Three correctness rules shape the implementation:
//
//   1. The unique key is lower(email) (an expression index). PostgREST's
//      on_conflict only matches a plain column constraint, so we do NOT use
//      .upsert() — we read existing emails, then INSERT new rows and UPDATE
//      existing ones separately. This is also what lets us preserve an existing
//      unsubscribe_token (a fresh one is minted ONLY on insert) and return exact
//      inserted/updated counts.
//
//   2. PostgREST has no subqueries, so "eligible" cannot be one SQL statement.
//      We push the column predicates to the query, fetch the live suppression
//      and already-sent sets separately, and exclude them in JS before slicing
//      to the limit.
//
//   3. Emails are always trimmed + lowercased before compare/store (the parser
//      already does this; we treat its output as canonical).
//
// Server-only: never import from a "use client" module.

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ParsedRecipient } from "./csv";

/** Template key used when checking who has already been sent the invite. */
const INVITE_TEMPLATE_KEY = "restart-london-invite";

/** Send statuses that make a recipient ineligible for a fresh send. */
const INELIGIBLE_SEND_STATUSES = ["sent", "queued"] as const;

export type RecipientRow = {
  id: string;
  email: string;
  full_name: string | null;
  first_name: string | null;
  internship_role: string | null;
  source_status: string | null;
  email_valid: boolean;
  email_corrected: boolean;
  suppressed: boolean;
  unsubscribe_token: string;
  send_status: string;
  last_sent_at: string | null;
};

/** The columns that make up a RecipientRow, as a select() string. */
const ROW_COLUMNS =
  "id, email, full_name, first_name, internship_role, source_status, email_valid, email_corrected, suppressed, unsubscribe_token, send_status, last_sent_at";

/**
 * Escape a search term for a PostgREST `.or(...ilike...)` filter. Mirrors the
 * escaping used on the applications list (admin/applications/page.tsx): the
 * value is wrapped in double quotes, and `%`, `_`, `\` are escaped as LIKE
 * metacharacters, then `"` and `\` are escaped for the PostgREST tokenizer.
 */
function ilikeOrPattern(term: string): string {
  const like = term.replace(/[\\%_]/g, (m) => `\\${m}`);
  return `"%${like.replace(/(["\\])/g, "\\$1")}%"`;
}

/**
 * Upsert a parsed batch into restart_london_recipients, keyed on lower(email).
 *
 * Done as read-then-split (see file header rule 1): we fetch which of the
 * batch's emails already exist, INSERT the new ones with a fresh
 * unsubscribe_token, and UPDATE the existing ones WITHOUT touching their token.
 * After writing, any address present in email_suppressions is flagged
 * suppressed=true. Rows with no email are counted invalid and never written.
 */
export async function importParsedRecipients(
  recipients: ParsedRecipient[],
): Promise<{
  inserted: number;
  updated: number;
  invalid: number;
  suppressedAtImport: number;
  total: number;
}> {
  const total = recipients.length;
  const db = supabaseAdmin();

  // Partition: rows with a usable email vs. the rest. Empty-email rows can't be
  // keyed and are reported as invalid without a DB write. Within the writable
  // set, last occurrence wins on duplicate email (the parser already deduped,
  // but we stay defensive so an INSERT never hits the unique index twice).
  let invalid = 0;
  const byEmail = new Map<string, ParsedRecipient>();
  for (const r of recipients) {
    const email = r.email.trim().toLowerCase();
    if (!email) {
      invalid++;
      continue;
    }
    if (!r.emailValid) invalid++;
    byEmail.set(email, { ...r, email });
  }

  const emails = [...byEmail.keys()];
  if (emails.length === 0) {
    return { inserted: 0, updated: 0, invalid, suppressedAtImport: 0, total };
  }

  // Which of these already exist? (chunk the IN list to stay under URL limits)
  const existing = new Set<string>();
  for (const chunk of chunkArray(emails, 200)) {
    const { data, error } = await db
      .from("restart_london_recipients")
      .select("email")
      .in("email", chunk);
    if (error) {
      throw new Error(`Could not read existing recipients: ${error.message}`);
    }
    for (const row of data ?? []) existing.add(row.email);
  }

  // Build the insert + update sets.
  const toInsert: Array<{
    email: string;
    full_name: string;
    first_name: string;
    internship_role: string;
    source_status: string;
    email_valid: boolean;
    email_corrected: boolean;
    unsubscribe_token: string;
    send_status: string;
  }> = [];
  const toUpdate: Array<{ email: string; r: ParsedRecipient }> = [];

  for (const [email, r] of byEmail) {
    if (existing.has(email)) {
      toUpdate.push({ email, r });
    } else {
      toInsert.push({
        email,
        full_name: r.fullName,
        first_name: r.firstName,
        internship_role: r.role,
        source_status: r.status,
        email_valid: r.emailValid,
        email_corrected: r.emailCorrected,
        unsubscribe_token: crypto.randomUUID(),
        send_status: "pending",
      });
    }
  }

  // INSERT new rows (chunked). Each carries its own fresh token.
  let inserted = 0;
  for (const chunk of chunkArray(toInsert, 200)) {
    const { data, error } = await db
      .from("restart_london_recipients")
      .insert(chunk)
      .select("id");
    if (error) {
      throw new Error(`Could not insert recipients: ${error.message}`);
    }
    inserted += (data ?? []).length;
  }

  // UPDATE existing rows one at a time, keyed on lower(email) via eq on the
  // already-lowercased column. Never touches unsubscribe_token or send_status,
  // so an in-flight send and a minted token both survive a re-import.
  let updated = 0;
  for (const { email, r } of toUpdate) {
    const { data, error } = await db
      .from("restart_london_recipients")
      .update({
        full_name: r.fullName,
        first_name: r.firstName,
        internship_role: r.role,
        source_status: r.status,
        email_valid: r.emailValid,
        email_corrected: r.emailCorrected,
      })
      .eq("email", email)
      .select("id");
    if (error) {
      throw new Error(`Could not update recipient ${email}: ${error.message}`);
    }
    updated += (data ?? []).length;
  }

  // Flag any imported address that is already suppressed. Fetch the live
  // suppression set for these emails, then update those rows in one filter.
  let suppressedAtImport = 0;
  const suppressedEmails: string[] = [];
  for (const chunk of chunkArray(emails, 200)) {
    const { data, error } = await db
      .from("email_suppressions")
      .select("email")
      .in("email", chunk);
    if (error) {
      throw new Error(`Could not read suppressions: ${error.message}`);
    }
    for (const row of data ?? []) suppressedEmails.push(row.email);
  }
  if (suppressedEmails.length > 0) {
    for (const chunk of chunkArray(suppressedEmails, 200)) {
      const { data, error } = await db
        .from("restart_london_recipients")
        .update({ suppressed: true })
        .in("email", chunk)
        .select("id");
      if (error) {
        throw new Error(`Could not flag suppressed recipients: ${error.message}`);
      }
      suppressedAtImport += (data ?? []).length;
    }
  }

  return { inserted, updated, invalid, suppressedAtImport, total };
}

/**
 * Paginated, optionally searched list of recipients. Search is a
 * case-insensitive substring over email + full_name. Returns the page rows plus
 * the total matching count (for pager UI).
 */
export async function listRecipients(opts: {
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ rows: RecipientRow[]; total: number }> {
  const db = supabaseAdmin();
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.max(1, opts.pageSize ?? 50);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = db
    .from("restart_london_recipients")
    .select(ROW_COLUMNS, { count: "exact" });

  const search = opts.search?.trim();
  if (search) {
    const pattern = ilikeOrPattern(search);
    query = query.or(`email.ilike.${pattern},full_name.ilike.${pattern}`);
  }

  const { data, error, count } = await query
    .order("created_at", { ascending: true })
    .range(from, to);

  if (error) {
    throw new Error(`Could not list recipients: ${error.message}`);
  }

  return { rows: (data ?? []) as RecipientRow[], total: count ?? 0 };
}

/**
 * Recipients eligible for a fresh invite send, in a stable order, capped by
 * `limit`. Eligible means: email_valid, NOT suppressed (column flag), send
 * status not already sent/queued, AND not present in either live exclusion set
 * (email_suppressions, or an already-'sent' email_sends row for this template).
 *
 * The two exclusion sets are fetched and applied in JS because PostgREST cannot
 * express the NOT IN (subquery) form. We over-fetch from the table (the column
 * predicates already narrow it hard) and slice to `limit` after exclusion.
 */
export async function eligibleRecipients(limit?: number): Promise<RecipientRow[]> {
  const db = supabaseAdmin();

  const { data, error } = await db
    .from("restart_london_recipients")
    .select(ROW_COLUMNS)
    .eq("email_valid", true)
    .eq("suppressed", false)
    .not("send_status", "in", `(${INELIGIBLE_SEND_STATUSES.join(",")})`)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    throw new Error(`Could not load eligible recipients: ${error.message}`);
  }

  const candidates = (data ?? []) as RecipientRow[];
  if (candidates.length === 0) return [];

  // Live exclusion sets, fetched once.
  const [suppressed, alreadySent] = await Promise.all([
    fetchSuppressedSet(db),
    fetchAlreadySentSet(db),
  ]);

  const eligible: RecipientRow[] = [];
  for (const row of candidates) {
    const email = row.email.trim().toLowerCase();
    if (suppressed.has(email)) continue;
    if (alreadySent.has(email)) continue;
    eligible.push(row);
    if (limit !== undefined && eligible.length >= limit) break;
  }

  return eligible;
}

/** All suppressed emails (lowercased) as a Set, for in-JS exclusion. */
async function fetchSuppressedSet(
  db: ReturnType<typeof supabaseAdmin>,
): Promise<Set<string>> {
  const set = new Set<string>();
  const { data, error } = await db.from("email_suppressions").select("email");
  if (error) {
    throw new Error(`Could not read suppressions: ${error.message}`);
  }
  for (const row of data ?? []) set.add(row.email.trim().toLowerCase());
  return set;
}

/** Emails already 'sent' the invite (lowercased) as a Set, for in-JS exclusion. */
async function fetchAlreadySentSet(
  db: ReturnType<typeof supabaseAdmin>,
): Promise<Set<string>> {
  const set = new Set<string>();
  const { data, error } = await db
    .from("email_sends")
    .select("to_email")
    .eq("template_key", INVITE_TEMPLATE_KEY)
    .eq("status", "sent");
  if (error) {
    throw new Error(`Could not read prior sends: ${error.message}`);
  }
  for (const row of data ?? []) set.add(row.to_email.trim().toLowerCase());
  return set;
}

/**
 * Headline counts for the admin dashboard. Each is a separate count query
 * (head:true, no rows transferred), run in parallel.
 */
export async function recipientCounts(): Promise<{
  total: number;
  valid: number;
  invalid: number;
  suppressed: number;
  sent: number;
  pending: number;
  corrected: number;
}> {
  const db = supabaseAdmin();
  const base = () =>
    db.from("restart_london_recipients").select("id", { count: "exact", head: true });

  const [total, valid, invalid, suppressed, sent, pending, corrected] =
    await Promise.all([
      base(),
      base().eq("email_valid", true),
      base().eq("email_valid", false),
      base().eq("suppressed", true),
      base().eq("send_status", "sent"),
      base().eq("send_status", "pending"),
      base().eq("email_corrected", true),
    ]);

  const read = (
    res: { count: number | null; error: { message: string } | null },
    label: string,
  ): number => {
    if (res.error) {
      throw new Error(`Could not count ${label}: ${res.error.message}`);
    }
    return res.count ?? 0;
  };

  return {
    total: read(total, "total"),
    valid: read(valid, "valid"),
    invalid: read(invalid, "invalid"),
    suppressed: read(suppressed, "suppressed"),
    sent: read(sent, "sent"),
    pending: read(pending, "pending"),
    corrected: read(corrected, "corrected"),
  };
}

/** Split an array into fixed-size chunks (for IN-list / batch-insert limits). */
function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}
