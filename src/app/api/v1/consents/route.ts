// POST /api/v1/consents — record the caller's consent decisions.
//
// ── WHAT THIS ROUTE PROMISES ───────────────────────────────────────────────
// Bearer-authenticated (`withActor`), owner-scoped (the write path keys every
// query on the verified `userId`, never a body field). Strictly validated: the
// body names only the closed set of consent types and decisions, an unknown key
// is a 400, and the client NEVER supplies a document version — the server pins
// it (`currentVersionFor`) so nobody records assent to a version they were not
// shown. A required consent (Terms, Privacy Notice) can only be GRANTED here;
// withdrawing it is leaving the service (account deletion), not a consent write.
//
// ── IDEMPOTENCY ────────────────────────────────────────────────────────────
// A required `Idempotency-Key` header (the /v1 write contract). The dedup that
// actually protects the data is state-based in `recordConsents`: re-POSTing the
// same batch inserts nothing new, so a lost-response retry cannot create
// duplicate consent events. See `consent-store.ts` for why it is content-based
// rather than key-based (0038 has no key column; adding one is a migration).
import "server-only";

import { z } from "zod";

import { ApiError, readJson, requireIdempotencyKey, withActor } from "@/lib/api/v1/route";
import { ok } from "@/lib/api/v1/response";
import {
  CONSENT_TYPES,
  REQUIRED_CONSENTS,
  isPermittedSettingsChange,
} from "@/lib/account/consent";
import { recordConsents } from "@/lib/account/consent-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The body's shape is the promise. `document_version` is deliberately ABSENT —
 * it is server-owned. `.strict()` refuses any unknown key (including a smuggled
 * `document_version` or `user_id`) with a 400 rather than silently ignoring it.
 */
const ConsentBody = z
  .object({
    source: z.enum(["ACCOUNT_CREATION", "ACCOUNT_SETTINGS"]),
    consents: z
      .array(
        z
          .object({
            type: z.enum(CONSENT_TYPES),
            decision: z.enum(["GRANTED", "WITHDRAWN"]),
          })
          .strict(),
      )
      .min(1)
      .max(CONSENT_TYPES.length),
  })
  .strict();

export const POST = withActor(async (userId, request) => {
  // Transport-level dedup metadata, validated before the body is even parsed.
  requireIdempotencyKey(request.headers.get("Idempotency-Key"));

  const parsed = ConsentBody.safeParse(await readJson(request));
  if (!parsed.success) {
    // The zod issue list names our field paths and echoes the input; neither
    // belongs on the wire.
    throw ApiError.badRequest(
      "Send { source, consents:[{type, decision}] } with valid types and decisions.",
    );
  }
  const { source, consents } = parsed.data;

  // One decision per type — a body granting AND withdrawing the same consent is
  // incoherent, and recording both would make "current" order-dependent.
  const seen = new Set<string>();
  for (const consent of consents) {
    if (seen.has(consent.type)) {
      throw ApiError.badRequest("Each consent type may appear at most once.");
    }
    seen.add(consent.type);

    // A required consent can never be withdrawn through this surface.
    if (!isPermittedSettingsChange(consent.type, consent.decision)) {
      throw ApiError.badRequest(
        "The Terms of Use and Privacy Notice cannot be withdrawn here.",
      );
    }
  }

  // Account creation must actually grant the required consents — recording a
  // "creation" that granted neither would leave an account with no basis to exist.
  if (source === "ACCOUNT_CREATION") {
    const granted = new Set(
      consents.filter((c) => c.decision === "GRANTED").map((c) => c.type),
    );
    if (!REQUIRED_CONSENTS.every((type) => granted.has(type))) {
      throw ApiError.badRequest(
        "Account creation must grant the Terms of Use and the Privacy Notice.",
      );
    }
  }

  const result = await recordConsents(userId, consents, source);
  if (!result.ok) {
    // The query fault, not its message: the driver's string names tables.
    throw new ApiError("INTERNAL", 500, "We couldn't record your choices. Try again.");
  }

  // 201: this records new consent events (or, on an idempotent retry, confirms
  // the state without creating any). The current state is returned so the client
  // renders what is actually recorded, not what it hoped it sent.
  return ok({ consents: result.status }, 201);
});
