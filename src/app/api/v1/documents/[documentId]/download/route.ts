import { requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { downloadErrorToApi } from "@/lib/property/document-http";
import { getDocumentDownload } from "@/lib/property/document-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A short-lived signed URL against the CLEAN bucket, for a READY document the
// caller may see. No clean object — and so no URL — exists before READY.
export const GET = withReadyActor(async (userId, _request, { params }) => {
  const documentId = requireUuid(params.documentId, "document id");
  const outcome = await getDocumentDownload(userId, documentId);
  if (!outcome.ok) throw downloadErrorToApi(outcome);
  return ok(outcome.data);
});
