import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { PartnerInvitationAccept } from "@/components/rewards/PartnerInvitationAccept";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Accept partner invitation",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PartnerInvitationAcceptPage() {
  const client = await supabaseServer();
  const { data: { user }, error } = await client.auth.getUser();
  const signedIn = !error && Boolean(user && !user.is_anonymous);
  return <AuthShell
    title={<>Review your partner invitation.</>}
    subtitle={<>Access stays inactive until both Accqui systems confirm the exact invitation.</>}
  >
    <PartnerInvitationAccept signedIn={signedIn} />
  </AuthShell>;
}
