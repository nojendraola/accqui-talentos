"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { rentEvidenceInput, submitRentEvidence } from "@/lib/rewards/rent-evidence";

export async function uploadRentEvidence(formData: FormData): Promise<never> {
  const parsed = rentEvidenceInput.safeParse({
    tenancyMonth: formData.get("tenancyMonth"), paymentDate: formData.get("paymentDate"),
    amountPounds: formData.get("amountPounds"), recipientType: formData.get("recipientType"),
    payerType: formData.get("payerType"), recipientName: formData.get("recipientName"),
  });
  const file = formData.get("document");
  if (!parsed.success || !(file instanceof File)) redirect("/app/rent?error=invalid");
  try { await submitRentEvidence(parsed.data, file); } catch { redirect("/app/rent?error=upload"); }
  revalidatePath("/app"); revalidatePath("/app/rent"); revalidatePath("/app/activity");
  redirect("/app/rent?submitted=1");
}

