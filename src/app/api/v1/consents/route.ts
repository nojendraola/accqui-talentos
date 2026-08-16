// POST /api/v1/consents — record the caller's consent decisions.
//
// ── WHAT THIS ROUTE PROMISES ───────────────────────────────────────────────
// Bearer-authenticated (`withActor`), owner-scoped (the write keys every query
// on the verified `userId`). Strictly validated. The PROVENANCE (`source`) is
// NOT accepted from the client — it is derived server-side. The document VERSION
// is server-authoritative: the client sends the version it PRESENTED, the server
// accepts it only when it exactly equals the current version (else
// `CONSENT_VERSION_SUPERSEDED`), and stores its own current version regardless.
// A required consent (Terms, Privacy Notice) may only be GRANTED here.
//
// ── IDEMPOTENCY IS ATOMIC ──────────────────────────────────────────────────
// A required `Idempotency-Key` header. The dedup boundary is the atomic
// `record_consents_idempotent` function (migration 0040), NOT a select-then-
// insert: same key + same body replays the original result; same key + a
// DIFFERENT body is `409 IDEMPOTENCY_KEY_REUSED`; two concurrent identical
// requests produce ONE consent batch.
import "server-only";

import { z } from "zod";

import { ApiError, readJson, requireIdempotencyKey, withActor } from "@/lib/api/v1/route";
import { ok } from "@/lib/api/v1/response";
import { CONSENT_TYPES, validatePresentedConsents } from "@/lib/account/consent";
import { recordConsents } from "@/lib/account/consent-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `source` is ABSENT — it is server-derived, never client-chosen (a client that
 * claimed `ACCOUNT_CREATION` on a settings change would forge provenance).
 * `documentVersion` is the version the client PRESENTED; the server validates it
 * against the current one. `.strict()` refuses any unknown key.
 */
const ConsentBody = z
  .object({
    consents: z
      .array(
        z
          .object({
            type: z.enum(CONSENT_TYPES),
            decision: z.enum(["GRANTED", "WITHDRAWN"]),
            documentVersion: z.string().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(CONSENT_TYPES.length),
  })
  .strict();

export const POST = withActor(async (userId, request) => {
  const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));

  const parsed = ConsentBody.safeParse(await readJson(request));
  if (!parsed.success) {
    throw ApiError.badRequest(
      "Send { consents:[{type, decision, documentVersion?}] } with valid types and decisions.",
    );
  }
  const { consents } = parsed.data;

  // ── VALIDATION + VERSION LOCK (pure, unit-tested in consent.test.ts) ──────
  // A granted versioned consent must present the CURRENT version; a superseded
  // one is the reachable 409 that sends the renter back to re-read.
  const invalid = validatePresentedConsents(consents);
  if (invalid === "SUPERSEDED") {
    throw new ApiError(
      "CONFLICT",
      409,
      "The documents were updated. Please review and accept the current versions.",
      { reason: "CONSENT_VERSION_SUPERSEDED" },
    );
  }
  if (invalid !== null) {
    throw ApiError.badRequest(
      {
        DUPLICATE_TYPE: "Each consent type may appear at most once.",
        REQUIRED_WITHDRAWAL: "The Terms of Use and Privacy Notice cannot be withdrawn here.",
        MISSING_VERSION: "Send the version of the document you accepted.",
        UNEXPECTED_VERSION: "Product updates carries no document version.",
      }[invalid],
    );
  }

  // Provenance (ACCOUNT_CREATION vs ACCOUNT_SETTINGS) and account-creation
  // completeness are derived and enforced INSIDE the atomic function, under one
  // per-user lock — the route never classifies provenance itself.
  const choices = consents.map((c) => ({ type: c.type, decision: c.decision }));
  const result = await recordConsents(userId, choices, idempotencyKey);
  if (!result.ok) {
    switch (result.reason) {
      case "KEY_REUSED":
        throw new ApiError(
          "CONFLICT",
          409,
          "That request was already made with different choices. Start again.",
          { reason: "IDEMPOTENCY_KEY_REUSED" },
        );
      case "CREATION_INCOMPLETE":
        // The DB refuses a first batch that omits ANY of the three — both
        // required grants AND an explicit product-updates answer (so "declined"
        // stays distinct from "never asked"). The old wording named only two.
        throw ApiError.badRequest(
          "Account setup must include the Terms of Use, Privacy Notice and your product-updates choice.",
        );
      case "RETRYABLE":
        throw new ApiError("UNAVAILABLE", 503, "We couldn't record your choices just then. Try again.");
      default:
        throw new ApiError("INTERNAL", 500, "We couldn't record your choices. Try again.");
    }
  }

  return ok({ consents: result.status }, 201);
});
