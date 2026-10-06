"use server";
import { revalidatePath } from "next/cache";
import { AdminLoyaltyError, adminLoyaltyTransport, type AdminLoyaltyActionState } from "@/lib/rewards/admin-loyalty";

/** UTC-labelled local date input; no machine/browser timezone or default expiry. */
function reviewExpiry(value: FormDataEntryValue | null): string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new AdminLoyaltyError("invalid");
  const candidate = `${value}:00.000Z`, time = Date.parse(candidate);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== candidate) throw new AdminLoyaltyError("invalid");
  return candidate;
}
export async function loyaltyAdminAction(pin: unknown, _previous: unknown, form: FormData): Promise<AdminLoyaltyActionState> {
  try {
    const fields = [...form.keys()].filter(key => !key.startsWith("$ACTION_"));
    const operation = form.get("operation");
    const expected = operation === "reviews" ? ["operation", "confirm", "validUntil"] : ["operation", "confirm"];
    if (fields.length !== expected.length || expected.some(key => form.getAll(key).length !== 1) || fields.some(key => !expected.includes(key))) throw new AdminLoyaltyError("invalid");
    await adminLoyaltyTransport.mutate(operation, pin, {
      confirm: form.get("confirm") === "on", ...(operation === "reviews" ? { validUntil: reviewExpiry(form.get("validUntil")) } : {}),
    });
    // A failed re-render must not turn a confirmed durable commit into an invitation to retry.
    let refreshed = true;
    try { revalidatePath("/admin/rewards/loyalty"); } catch { refreshed = false; }
    return { status: "committed", reloadRequired: !refreshed, operation: operation === "reviews" ? "reviews" : operation === "publish" ? "publish" : "revoke",
      message: `${operation === "reviews" ? "Review recorded with your chosen expiry." : operation === "publish" ? "Publication recorded." : "Publication revoked. Existing reward history is preserved."}${refreshed ? "" : " Reload to see the current record."}` };
  } catch (error) {
    const code = error instanceof AdminLoyaltyError ? error.code : "unavailable";
    const reloadRequired = !(error instanceof AdminLoyaltyError) || error.attempted || code === "conflict";
    const message = code === "disabled" ? "Loyalty administration is switched off."
      : code === "forbidden" ? "A current Rewards Super Admin session and grant are required."
      : code === "origin" ? "Open this workspace directly on Accqui."
      : code === "invalid" ? "Confirm the exact program and choose a valid future review expiry in UTC."
      : code === "conflict" ? "The version, reviews or publication state changed, or current approval is missing."
      : "The service could not confirm the outcome. No success is assumed.";
    return { status: "error", reloadRequired, message: `${message}${reloadRequired ? " Reload and reconcile the stored record before another action; do not automatically retry." : ""}` };
  }
}
