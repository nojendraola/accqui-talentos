import { redirect } from "next/navigation";

export default function PublicCatalogueRedirect() {
  redirect("/rent-rewards#live-rewards");
}
