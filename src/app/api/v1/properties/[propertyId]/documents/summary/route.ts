import { ApiError, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { getDocumentSummary } from "@/lib/property/document-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Viewer-visible READY document count for the Move-In Hub card. DB-computed; a
// read fault is READ_FAILED (500), never a fabricated zero.
export const GET = withReadyActor(async (userId, _request, { params }) => {
  const propertyId = requireUuid(params.propertyId, "property id");
  const outcome = await getDocumentSummary(userId, propertyId);
  if (!outcome.ok) {
    if (outcome.reason === "DOCUMENTS_DISABLED") throw ApiError.featureDisabled(outcome.message, 503);
    throw new ApiError("INTERNAL", 500, outcome.message);
  }
  return ok(outcome.data);
});
