import { requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { finalizeErrorToApi } from "@/lib/property/document-http";
import { finalizeDocument } from "@/lib/property/document-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Finalise a document upload: the server verifies the STORED bytes (size, MIME
// signature, SHA-256), commits the provenance and enqueues exactly one scan job.
export const POST = withReadyActor(async (userId, _request, { params }) => {
  const documentId = requireUuid(params.documentId, "document id");
  const outcome = await finalizeDocument(userId, documentId);
  if (!outcome.ok) throw finalizeErrorToApi(outcome);
  return ok(outcome.data);
});
