"use server";
import { createCaseAction } from "@/app/app/rent/cases/action-handler";
import type { CaseActionState } from "@/lib/rewards/evidence-cases-contract";
export async function challengeTransitionAction(previous: unknown, form: FormData): Promise<CaseActionState> {
  return createCaseAction(["challenge_transition"])(previous, form);
}
