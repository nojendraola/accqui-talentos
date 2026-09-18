import { authorizeSuperAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { PartnerInvitationAdminClient } from "./PartnerInvitationAdminClient";

export async function PartnerInvitationAdmin() {
  const auth = await authorizeSuperAdmin();
  if (!auth.ok) return <section className="rounded-[var(--radius-lg)] border border-amber-200 bg-amber-50 p-6">
    <h2 className="text-lg font-bold">Founder approval required</h2>
    <p className="mt-2 text-sm text-amber-900">Only a current super admin can create or revoke partner access.</p>
  </section>;

  const { data, error } = await supabaseAdmin().from("rewards_partner_invitations")
    .select("id, user_id, partner_id, role, status, expires_at, accepted_at, revoked_at, created_at")
    .order("created_at", { ascending: false }).limit(50);
  return <PartnerInvitationAdminClient
    enabled={process.env.REWARDS_PARTNER_PROVISIONING_ENABLED === "true"}
    loadFailed={Boolean(error)}
    invitations={(data ?? []).map((row) => ({
      id: row.id, userId: row.user_id, partnerId: row.partner_id,
      role: row.role, status: row.status, expiresAt: row.expires_at,
      acceptedAt: row.accepted_at, revokedAt: row.revoked_at,
    }))}
  />;
}
