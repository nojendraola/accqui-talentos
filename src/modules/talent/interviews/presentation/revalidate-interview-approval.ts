import "server-only";

import { revalidatePath } from "next/cache";

export function revalidateInterviewApproval(applicantId: string): void {
  revalidatePath("/admin/interviews");
  revalidatePath(`/admin/applications/${applicantId}`);
  revalidatePath("/admin/applications");
  revalidatePath("/admin");
}
