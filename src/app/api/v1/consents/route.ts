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
import {
  CONSENT_TYPES,
  REQUIRED_CONSENTS,
  type ConsentSource,
  canonicalConsentRequest,
  currentVersionFor,
  isPermittedSettingsChange,
  isVersionedConsent,
} from "@/lib/account/consent";
import { getConsentStatusFor, recordConsents } from "@/lib/account/consent-store";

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

  const seen = new Set<string>();
  for (const consent of consents) {
    if (seen.has(consent.type)) {
      throw ApiError.badRequest("Each consent type may appear at most once.");
    }
    seen.add(consent.type);

    if (!isPermittedSettingsChange(consent.type, consent.decision)) {
      throw ApiError.badRequest("The Terms of Use and Privacy Notice cannot be withdrawn here.");
    }

    // ── VERSION LOCK ──────────────────────────────────────────────────────
    if (isVersionedConsent(consent.type)) {
      if (consent.decision === "GRANTED") {
        if (consent.documentVersion === undefined) {
          throw ApiError.badRequest("Send the version of the document you accepted.");
        }
        if (consent.documentVersion !== currentVersionFor(consent.type)) {
          // The renter accepted words that are no longer current — refuse and
          // send them back to re-read. This is the reachable superseded path.
          throw new ApiError(
            "CONFLICT",
            409,
            "The documents were updated. Please review and accept the current versions.",
            { reason: "CONSENT_VERSION_SUPERSEDED" },
          );
        }
      }
    } else if (consent.documentVersion !== undefined) {
      throw ApiError.badRequest("Product updates carries no document version.");
    }
  }

  // ── SERVER-DERIVED PROVENANCE ───────────────────────────────────────────
  // First time the required consents are granted = account creation; a later
  // change once they exist = a settings change. Derived, never trusted from the
  // client. (A read for provenance only — the dedup boundary is the atomic RPC.)
  const existing = await getConsentStatusFor(userId);
  if (!existing.ok) {
    throw new ApiError("INTERNAL", 500, "We couldn't record your choices. Try again.");
  }
  const alreadyOnboarded = REQUIRED_CONSENTS.some((type) =>
    existing.status.some((s) => s.type === type && s.decision === "GRANTED"),
  );
  const source: ConsentSource = alreadyOnboarded ? "ACCOUNT_SETTINGS" : "ACCOUNT_CREATION";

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

  const choices = consents.map((c) => ({ type: c.type, decision: c.decision }));
  const result = await recordConsents(
    userId,
    choices,
    source,
    idempotencyKey,
    canonicalConsentRequest(choices),
  );
  if (!result.ok) {
    switch (result.reason) {
      case "KEY_REUSED":
        throw new ApiError(
          "CONFLICT",
          409,
          "That request was already made with different choices. Start again.",
          { reason: "IDEMPOTENCY_KEY_REUSED" },
        );
      case "RETRYABLE":
        throw new ApiError("UNAVAILABLE", 503, "We couldn't record your choices just then. Try again.");
      default:
        throw new ApiError("INTERNAL", 500, "We couldn't record your choices. Try again.");
    }
  }

  return ok({ consents: result.status }, 201);
});
