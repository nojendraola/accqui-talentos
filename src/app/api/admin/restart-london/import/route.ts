// POST /api/admin/restart-london/import
//
// Accept a multipart FormData upload (field "file") containing the Restart
// London recipient CSV (up to ~4MB), parse it into normalised recipients, and
// upsert them into restart_london_recipients via the shared import service.
//
// WHY A ROUTE HANDLER (not a server action): server actions cap the request
// body at ~1MB, which a few-thousand-row CSV can exceed. Route handlers have
// no such limit, so the founder can paste the whole export in one go.
//
// SAFETY POSTURE:
//   - Admin-gated FIRST: authorizeAdmin() runs before the file is even read,
//     and returns a clean 401/403 JSON (it does not throw).
//   - The CSV is never written to disk. We read it straight into memory with
//     file.text() and hand the string to the pure parser.
//   - parseRestartLondonCsv is side-effect free (lowercasing + dedupe + domain
//     correction + validity flags all happen there); importParsedRecipients is
//     the only writer and it handles suppression/upsert.
//   - The audit write is best-effort (logAudit never throws), so a logging
//     failure can never fail an otherwise-successful import.

import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { parseRestartLondonCsv } from "@/lib/restart-london/csv";
import { importParsedRecipients } from "@/lib/restart-london/recipients";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  // --- 1. Auth gate (returns the right HTTP status, never throws) -----------
  const auth = await authorizeAdmin();
  if (!auth.ok) {
    return Response.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  // --- 2. Read the multipart upload -----------------------------------------
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json(
      { ok: false, error: "Expected multipart/form-data." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return Response.json(
      { ok: false, error: "A CSV file must be provided in the 'file' field." },
      { status: 400 },
    );
  }

  // --- 3. Parse + import -----------------------------------------------------
  try {
    // Read the CSV into memory as text — never persisted to disk.
    const text = await file.text();

    const { recipients, summary: parseSummary } = parseRestartLondonCsv(text);
    const importSummary = await importParsedRecipients(recipients);

    const summary = { ...parseSummary, ...importSummary };

    // Best-effort audit trail — logAudit swallows its own errors.
    await logAudit({
      action: "restart_london.import",
      entityType: "restart_london",
      actorId: auth.ctx.userId,
      actorEmail: auth.ctx.email,
      metadata: { ...parseSummary, ...importSummary },
    });

    return Response.json({ ok: true, summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[restart-london/import] failed:", err);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
