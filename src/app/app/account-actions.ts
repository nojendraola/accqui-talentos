"use server";

import { redirect } from "next/navigation";
import { deleteRewardsAccount, type AccountDeletionOutcome } from "@/lib/rewards/account-deletion";

export type DeleteAccountState = { status: "idle" } | AccountDeletionOutcome;

export async function deleteAccountAction(_previous: DeleteAccountState, formData: FormData): Promise<DeleteAccountState> {
  if (formData.get("confirm") !== "delete") return { status: "idle" };
  const outcome = await deleteRewardsAccount();
  if (outcome.status === "deleted") redirect("/account-deletion/confirmed");
  return outcome;
}
