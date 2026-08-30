import "server-only";

import { revalidatePath } from "next/cache";

export function revalidateInterviewOutcome(applicantId: string): void {
  revalidatePath("/admin/interviews");
  revalidatePath(`/admin/applications/${applicantId}`);
  revalidatePath("/admin");
}
