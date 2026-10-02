"use server";

import { revalidatePath } from "next/cache";
import { isMemberConsentFlowEnabled, memberConsentReturnPath } from "@/lib/rewards/consent-flow";
import { memberConsentSaveInputSchema } from "@/lib/rewards/consent-contract";
import { MemberConsentTransportError, saveMemberConsents } from "@/lib/rewards/member-consents";

export async function saveMemberConsentAction(raw: unknown): Promise<{ ok: true; redirectTo?: string } | { ok: false; message: string }> {
  if (!isMemberConsentFlowEnabled()) return { ok: false, message: "Preferences are not open yet." };
  // Unknown fields are rejected, including member identifiers and policy hashes.
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, message: "Review your choices and try again." };
  const { next, ...payload } = raw as Record<string, unknown>;
  if (next !== undefined && typeof next !== "string") return { ok: false, message: "Review your choices and try again." };
  const input = memberConsentSaveInputSchema.safeParse(payload);
  if (!input.success) return { ok: false, message: "Review your choices and try again." };
  try {
    await saveMemberConsents(input.data);
    revalidatePath("/app/preferences");
    return input.data.mode === "onboarding" ? { ok: true, redirectTo: memberConsentReturnPath(next) } : { ok: true };
  } catch (error) {
    const code = error instanceof MemberConsentTransportError ? error.code : "unavailable";
    return { ok: false, message: code === "authentication" ? "Sign in again before saving your choices."
      : code === "stale" ? "The documents or your saved choices changed. Refresh and review them before retrying."
      : "We could not confirm the result. Retry your unchanged choices; the request will not be recorded twice." };
  }
}
