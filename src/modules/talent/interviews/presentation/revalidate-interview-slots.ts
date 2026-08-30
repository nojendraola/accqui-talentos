import "server-only";

import { revalidatePath } from "next/cache";

export function revalidateInterviewSlots(applicantId: string): void {
  revalidatePath("/admin/interviews");
  revalidatePath(`/admin/applications/${applicantId}`);
}
