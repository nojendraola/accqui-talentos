import "server-only";

import { revalidatePath } from "next/cache";

export function revalidateApplicantStatus(applicantId: string): void {
  revalidatePath(`/admin/applications/${applicantId}`);
  revalidatePath("/admin/applications");
  revalidatePath("/admin");
}
