import { z } from "zod";
import {
  isRentEvidenceEnabled,
  isRentEvidenceUploadsPaused,
  RentEvidenceError,
  submitRentEvidence,
} from "@/lib/rewards/rent-evidence";
import { isPendingRentEvidenceAward, RENT_UPLOADS_PAUSED_COPY, rentEvidenceCopy } from "@/lib/rewards/rent-evidence-copy";
import { RENT_EVIDENCE_MAX_BYTES, validateRentEvidence } from "@/lib/rewards/rent-evidence-policy";
import { isSameOriginRewardsRequest } from "@/lib/rewards/request-origin";

// Rent evidence is uploaded through this route rather than a Server Action:
// Server Actions cap bodies at 1 MB (raising that would raise it for every
// action) and cannot report upload progress. This route accepts exactly one
// bounded document and forwards it with the renter's own session.

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" } as const;
// Multipart framing adds boundaries and part headers around the document.
const MAX_REQUEST_BYTES = RENT_EVIDENCE_MAX_BYTES + 64 * 1024;

function failure(status: number, code: string, message: string, fieldErrors?: Record<string, string>) {
  return Response.json({ ok: false, code, message, ...(fieldErrors ? { fieldErrors } : {}) }, { status, headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  if (!isRentEvidenceEnabled()) {
    return failure(503, "disabled", "Rent rewards are not open yet. Nothing was uploaded.");
  }
  // A pause refuses before the body is read or the Rewards API is contacted.
  if (isRentEvidenceUploadsPaused()) {
    return failure(503, "paused", RENT_UPLOADS_PAUSED_COPY.refusal);
  }
  if (!isSameOriginRewardsRequest(request)) {
    return failure(403, "forbidden", "This upload did not come from Accqui Rewards. Refresh the page and try again.");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "NaN");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    return failure(413, "too_large", "This file is over 8 MB. Use a smaller screenshot or PDF.");
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return failure(415, "invalid", "Upload the evidence using the form on this page.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return failure(400, "invalid", "We could not read that upload. Try again.");
  }

  const file = form.get("document");
  const document = file instanceof File ? file : null;
  const validation = validateRentEvidence({
    tenancyMonth: form.get("tenancyMonth"),
    paymentDate: form.get("paymentDate"),
    amountPounds: form.get("amountPounds"),
    recipientType: form.get("recipientType"),
    payerType: form.get("payerType"),
    recipientName: form.get("recipientName"),
  }, document);
  if (!validation.ok) {
    return failure(422, "invalid", "Check the highlighted details and try again.", validation.errors);
  }
  const idempotencyKey = z.uuid().safeParse(form.get("idempotencyKey"));
  if (!idempotencyKey.success || !document) {
    return failure(400, "invalid", "Refresh the page and try again.");
  }

  try {
    const result = await submitRentEvidence(validation.fields, document, idempotencyKey.data);
    const copy = rentEvidenceCopy(result);
    return Response.json({
      ok: true,
      result: {
        id: result.id,
        tenancyMonth: result.tenancyMonth,
        status: result.status,
        pointsAwarded: result.pointsAwarded,
        pointsState: isPendingRentEvidenceAward(result) ? "pending" : result.status === "verified" && result.pointsAwarded > 0 ? "confirmed" : "none",
        createdAt: result.createdAt,
        label: copy.label,
        detail: copy.detail,
      },
    }, { status: 200, headers: NO_STORE });
  } catch (error) {
    const code = error instanceof RentEvidenceError ? error.code : "unavailable";
    switch (code) {
      case "disabled":
        return failure(503, "disabled", "Rent rewards are not open yet. Nothing was uploaded.");
      case "paused":
        return failure(503, "paused", RENT_UPLOADS_PAUSED_COPY.refusal);
      case "authentication":
        return failure(401, "authentication", "Your session has ended. Sign in again, then resubmit.");
      case "invalid_file":
        return failure(422, "invalid", "This file could not be used. Upload a JPG, PNG or PDF of the payment.", { document: "Upload a JPG, PNG or PDF of the payment." });
      case "too_large":
        return failure(413, "too_large", "This file is over 8 MB. Use a smaller screenshot or PDF.");
      case "rate_limited":
        return failure(429, "rate_limited", "You have made several submissions in a short time. Wait a few minutes, then try again.");
      case "conflict":
        return failure(409, "conflict", "This submission changed while it was being checked. Choose the file again and resubmit.");
      default:
        return failure(503, "unavailable", "We could not reach the verification service. Nothing has been charged or lost. Try again in a moment.");
    }
  }
}
