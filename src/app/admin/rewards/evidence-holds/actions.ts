"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { evidenceHoldsEnabled, EvidenceHoldTransportError, mutateEvidenceHold } from "@/lib/rewards/evidence-holds";
import { evidenceHoldMutationSchema, type EvidenceHoldActionState } from "@/lib/rewards/evidence-holds-contract";

const actionStateSchema = z.object({ status: z.enum(["idle", "done", "failed"]), message: z.string().max(500), requestId: z.uuid(),
  uncertain: z.boolean().optional(), submitted: evidenceHoldMutationSchema.refine((mutation) => JSON.stringify(mutation).length <= 2_048).optional(),
}).strict();

export async function evidenceHoldAction(previous: unknown, form: FormData): Promise<EvidenceHoldActionState> {
  const prior = actionStateSchema.safeParse(previous);
  if (!prior.success || !(form instanceof FormData)) return { status: "failed", message: "Refresh this workspace before submitting a hold request.", requestId: crypto.randomUUID() };
  // Every branch, including default-off refusal, uses only this bounded parsed
  // snapshot. The caller's previous message is never echoed or logged.
  const current = prior.data;
  const failed = (message: string, uncertain = current.uncertain ?? false): EvidenceHoldActionState => ({
    status: "failed", message, requestId: current.requestId, uncertain,
    ...(current.submitted ? { submitted: current.submitted } : {}),
  });
  if (!evidenceHoldsEnabled()) return failed("Evidence hold controls are switched off in this environment.");
  const operation = form.get("operation");
  const allowed = new Set(["operation", "memberId", "evidenceId", "requestId",
    ...(operation === "place" ? ["reason", "caseRef", "reviewAt"] : operation === "review" ? ["holdId", "reviewAt"] : operation === "release" ? ["holdId", "confirmRelease"] : []),
  ]);
  for (const key of form.keys()) {
    // Next's internal action references are framework metadata, never API data.
    if (key.startsWith("$ACTION_")) continue;
    if (!allowed.has(key) || form.getAll(key).length !== 1) return failed("Check the form and refresh the queue before trying again.");
  }
  const review = form.get("reviewAt");
  const reviewAt = typeof review === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(review) ? `${review}:00.000Z` : review;
  const raw = { operation, memberId: form.get("memberId"), evidenceId: form.get("evidenceId"), requestId: form.get("requestId"),
    ...(operation === "place" ? { reason: form.get("reason"), caseRef: form.get("caseRef"), reviewAt } : {}),
    ...(operation === "review" ? { holdId: form.get("holdId"), reviewAt } : {}),
    ...(operation === "release" ? { holdId: form.get("holdId") } : {}),
  };
  const parsed = evidenceHoldMutationSchema.safeParse(raw);
  if (!parsed.success || parsed.data.requestId !== current.requestId
    || (operation === "release" && form.get("confirmRelease") !== "release")
    || (!current.uncertain && operation !== "release" && Date.parse(String(reviewAt)) <= Date.now())) return failed("Use valid record IDs, an opaque case reference and a future UTC review date. Confirm any release explicitly.");
  if (current.uncertain && (!current.submitted || JSON.stringify(parsed.data) !== JSON.stringify(current.submitted))) {
    return failed("The earlier result is unknown. Retry the unchanged request or reconcile the queue before starting a new operation.", true);
  }
  try {
    await mutateEvidenceHold(parsed.data);
  } catch (error) {
    const code = error instanceof EvidenceHoldTransportError ? error.code : "unavailable";
    const message = code === "forbidden" ? "A current Accqui Super Admin session and active operations membership are required."
      : code === "disabled" ? "Evidence hold controls are switched off in this environment."
      : code === "origin" ? "Open this workspace directly on Accqui and try again."
      : code === "conflict" ? "The record changed or this request conflicts with an earlier operation. Reconcile the queue before retrying."
      : code === "missing" ? "That exact evidence or hold record is unavailable. Check the references in the queue."
      : "The service could not confirm the result. Retry this unchanged request; do not assume the hold was changed.";
    return { status: "failed", message, requestId: current.requestId, uncertain: code === "unavailable" || current.uncertain === true, submitted: parsed.data };
  }
  revalidatePath("/admin/rewards/evidence-holds");
  return { status: "done", message: operation === "release" ? "Release confirmed. This does not delete evidence or override any other hold."
    : operation === "review" ? "Review date confirmed. The hold remains active."
    : "Hold confirmed. It stays active until explicitly released.", requestId: crypto.randomUUID() };
}
