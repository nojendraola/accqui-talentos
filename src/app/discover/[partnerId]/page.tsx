import { redirect } from "next/navigation";

export default async function PublicPartnerRedirect({ params }: { params: Promise<{ partnerId: string }> }) {
  const { partnerId } = await params;
  redirect(`/auth/signin?next=${encodeURIComponent(`/app/partner/${partnerId}`)}`);
}
