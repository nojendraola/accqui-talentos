import { requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { withdrawErrorToApi } from "@/lib/property/document-http";
import { withdrawDocument } from "@/lib/property/document-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Withdraw a document — idempotently move it to PURGE_REQUESTED. The purge
// executor (an internal cleanup job) later erases the bytes and tombstones the row.
export const POST = withReadyActor(async (userId, _request, { params }) => {
  const documentId = requireUuid(params.documentId, "document id");
  const outcome = await withdrawDocument(userId, documentId);
  if (!outcome.ok) throw withdrawErrorToApi(outcome);
  return ok(outcome.data);
});
