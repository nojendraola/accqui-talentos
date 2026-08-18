import { z } from "zod";

import { ApiError, readJson, requireIdempotencyKey, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { authorizeErrorToApi } from "@/lib/property/document-http";
import { authorizeDocumentUpload, listDocuments } from "@/lib/property/document-service";
import { isIsoDate } from "@/lib/property/occupancy";

// The service role + the DB advisory-lock RPC + storage seam all need Node.
export const runtime = "nodejs";
// A per-actor read/write resolved at request time. Never prerendered or cached.
export const dynamic = "force-dynamic";

const AuthorizeBody = z.object({
  documentType: z.string(),
  source: z.string(),
  visibility: z.string(),
  title: z.string().nullish(),
  expiresAt: z.string().refine(isIsoDate, "expiresAt must be an ISO calendar date").nullish(),
  mimeType: z.string(),
  declaredSizeBytes: z.number().int().positive(),
  supersedesDocumentId: z.string().uuid().nullish(),
});

export const GET = withReadyActor(async (userId, _request, { params }) => {
  const propertyId = requireUuid(params.propertyId, "property id");
  const outcome = await listDocuments(userId, propertyId);
  if (!outcome.ok) {
    if (outcome.reason === "DOCUMENTS_DISABLED") throw ApiError.featureDisabled(outcome.message, 503);
    throw new ApiError("INTERNAL", 500, outcome.message);
  }
  return ok(outcome.data);
});

export const POST = withReadyActor(async (userId, request, { params }) => {
  const propertyId = requireUuid(params.propertyId, "property id");
  const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));

  const body = await readJson(request);
  const parsed = AuthorizeBody.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".") || "request body";
    throw ApiError.badRequest(`Check the "${field}" you sent and try again.`);
  }

  const outcome = await authorizeDocumentUpload(userId, propertyId, {
    documentType: parsed.data.documentType as never,
    source: parsed.data.source as never,
    visibility: parsed.data.visibility as never,
    title: parsed.data.title ?? null,
    expiresAt: parsed.data.expiresAt ?? null,
    mimeType: parsed.data.mimeType as never,
    declaredSizeBytes: parsed.data.declaredSizeBytes,
    idempotencyKey,
    supersedesDocumentId: parsed.data.supersedesDocumentId ?? null,
  });
  if (!outcome.ok) throw authorizeErrorToApi(outcome);
  return ok(outcome.data, 201);
});
