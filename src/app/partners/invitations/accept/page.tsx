import { redirect } from "next/navigation";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";

export const dynamic = "force-dynamic";

export default async function PartnerInvitationAcceptPage() {
  const current = await currentBrowserIdentity();
  redirect(current.ok ? "/partners/portal" : "/auth/signin?next=/partners/portal");
}
