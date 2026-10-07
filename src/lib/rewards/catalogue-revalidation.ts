import "server-only";
import { revalidatePath } from "next/cache";

/** Call only after the GCP API confirms an applied catalogue command. */
export function revalidateCatalogueViews(): void {
  revalidatePath("/rent-rewards");
  revalidatePath("/rent-rewards/partners/[partnerId]", "page");
  revalidatePath("/rent-rewards/partners/[partnerId]/opengraph-image", "page");
  revalidatePath("/discover/[partnerId]", "page");
  revalidatePath("/app/[[...section]]", "page");
  revalidatePath("/sitemap.xml");
}
