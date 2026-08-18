import { z } from "zod";

import { ApiError, readJson, requireIdempotencyKey, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { authorizeErrorToApi } from "@/lib/property/document-http";
import { supersedeDocument } from "@/lib/property/document-service";
import { isIsoDate } from "@/lib/property/occupancy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SupersedeBody = z.object({
  documentType: z.string(),
  source: z.string(),
  visibility: z.string(),
  title: z.string().nullish(),
  expiresAt: z.string().refine(isIsoDate, "expiresAt must be an ISO calendar date").nullish(),
  mimeType: z.string(),
  declaredSizeBytes: z.number().int().positive(),
});

// Authorise a REPLACEMENT for a READY document. The replacement is a new upload
// that walks the full lifecycle; the original stays current until the replacement
// reaches READY, when it is superseded in the same transaction.
export const POST = withReadyActor(async (userId, request, { params }) => {
  const documentId = requireUuid(params.documentId, "document id");
  const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));

  const body = await readJson(request);
  const parsed = SupersedeBody.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".") || "request body";
    throw ApiError.badRequest(`Check the "${field}" you sent and try again.`);
  }

  const outcome = await supersedeDocument(userId, documentId, {
    documentType: parsed.data.documentType as never,
    source: parsed.data.source as never,
    visibility: parsed.data.visibility as never,
    title: parsed.data.title ?? null,
    expiresAt: parsed.data.expiresAt ?? null,
    mimeType: parsed.data.mimeType as never,
    declaredSizeBytes: parsed.data.declaredSizeBytes,
    idempotencyKey,
  });
  if (!outcome.ok) throw authorizeErrorToApi(outcome);
  return ok(outcome.data, 201);
});
