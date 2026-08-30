import "server-only";

import { revalidatePath } from "next/cache";

export function revalidateInterviewCancellation(applicantId: string): void {
  revalidatePath("/admin/interviews");
  revalidatePath(`/admin/applications/${applicantId}`);
}
