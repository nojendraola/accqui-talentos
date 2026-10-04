import "server-only";
import { revalidatePath } from "next/cache";
import { caseActionStateSchema, caseKind, caseLink, caseMutationSchema, isAdminCaseMutation, type CaseActionState, type CaseMutation } from "@/lib/rewards/evidence-cases-contract";
import { evidenceCasesEnabled, evidenceCasesTransport, EvidenceCasesError } from "@/lib/rewards/evidence-cases-transport";

export function createCaseAction(operations: readonly CaseMutation["operation"][]) {
  return async (previous: unknown, form: FormData): Promise<CaseActionState> => {
    const prior = caseActionStateSchema.safeParse(previous);
    if (!prior.success || !(form instanceof FormData)) return { status: "failed", message: "Refresh this page before submitting a case request.", requestId: crypto.randomUUID() };
    const current = prior.data;
    const failed = (message: string): CaseActionState => ({ status: "failed", message, requestId: current.requestId,
      ...(current.uncertain ? { uncertain: true, submitted: current.submitted } : {}) });
    if (current.status === "done") return failed("This request is already confirmed. Open its case before starting another request.");
    const raw: Record<string, unknown> = Object.create(null); let bytes = 0;
    const fields = new Set(["operation", "requestId", "evidenceId", "caseId", "memberId", "category", "requestReference", "expectedRevision", "action", "decision", "reasonCode", "reasonReference", "expectedUpdatedAt", "explanation", "disposition"]);
    for (const [key, value] of form) {
      if (key.startsWith("$ACTION_")) continue;
      if (!fields.has(key) || typeof value !== "string" || form.getAll(key).length !== 1) return failed("Use each form field once; files and attachments are not accepted here.");
      bytes += new TextEncoder().encode(key + value).byteLength;
      if (bytes > 4096) return failed("This request is too large. Do not paste documents or private identifiers into explanations.");
      raw[key] = key === "expectedRevision" && /^(?:0|[1-9]\d?)$/.test(value) ? Number(value) : value;
    }
    const parsed = caseMutationSchema.safeParse(raw);
    if (!parsed.success || !operations.includes(parsed.data.operation) || parsed.data.requestId !== current.requestId) return failed("Check the required UUID references, revision, category and explanation. Refresh a stale case before trying again.");
    const mutation = parsed.data;
    if (current.uncertain && (!current.submitted || JSON.stringify(mutation) !== JSON.stringify(current.submitted))) return failed("The earlier result is unknown. Retry the exact unchanged request or reconcile the case before starting again.");
    if (!evidenceCasesEnabled(caseKind(mutation), isAdminCaseMutation(mutation))) return failed("These case controls are switched off in this environment.");
    let item;
    try { item = await evidenceCasesTransport.mutate(mutation, current.uncertain === true); }
    catch (error) {
      const code = error instanceof EvidenceCasesError ? error.code : "unavailable";
      const message = code === "disabled" ? "These case controls are switched off in this environment."
        : code === "forbidden" ? "A current verified GCP session and the required active member or Super Admin authority are needed."
        : code === "origin" ? "Open this page directly on Accqui and submit from the same origin."
        : code === "conflict" ? "The case changed or this request conflicts with an earlier operation. Refresh and reconcile the current case."
        : code === "missing" ? "That exact case or evidence record is unavailable to this account."
        : code === "invalid" ? "The service refused this request. Check the references and current case state."
        : "The service could not confirm the outcome. Retry the unchanged request; do not assume anything changed.";
      return { status: "failed", message, requestId: current.requestId, uncertain: code === "unavailable" || current.uncertain === true, submitted: mutation };
    }
    const link = caseLink(caseKind(mutation), item, isAdminCaseMutation(mutation));
    // Cache invalidation is not the mutation acknowledgement. An invalidation
    // failure must never turn a confirmed write into an uncertain retry.
    try { revalidatePath("/app/rent/cases"); revalidatePath(`/admin/rewards/${caseKind(mutation) === "privacy" ? "privacy-cases" : "rent-challenges"}`); } catch { /* The confirmed-case link reads no-store. */ }
    return { status: "done", requestId: crypto.randomUUID(), caseLink: link,
      message: caseKind(mutation) === "privacy" ? "Privacy case update confirmed. An assessment is not erasure; no evidence was deleted by this action."
        : "Challenge update confirmed. This records an explanation only; no points, ledger or rent verification were changed." };
  };
}
