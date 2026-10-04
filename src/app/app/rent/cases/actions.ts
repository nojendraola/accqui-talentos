"use server";
import { createCaseAction } from "./action-handler";
import type { CaseActionState } from "@/lib/rewards/evidence-cases-contract";
export async function memberCaseAction(previous: unknown, form: FormData): Promise<CaseActionState> {
  return createCaseAction(["privacy_request", "privacy_response", "challenge_open"])(previous, form);
}
