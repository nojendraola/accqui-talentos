import { redirect } from "next/navigation";
import { publicProductHref } from "@/lib/public-navigation";

export const dynamic = "force-dynamic";

export default async function PublicPartnerRedirect({ params }: { params: Promise<{ partnerId: string }> }) {
  const { partnerId } = await params;
  redirect(publicProductHref("rewards", `/rent-rewards/partners/${encodeURIComponent(partnerId)}`));
}
