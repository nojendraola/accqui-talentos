import { getAdminPartnerAccessSummary, requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { PartnerInvitationAdminClient } from "./PartnerInvitationAdminClient";

export async function PartnerInvitationAdmin() {
  try { await requireRewardsSuperAdmin(); } catch { return <section className="rounded-[var(--radius-lg)] border border-amber-200 bg-amber-50 p-6">
    <h2 className="text-lg font-bold">Founder approval required</h2>
    <p className="mt-2 text-sm text-amber-900">Only a current super admin can create or revoke partner access.</p>
  </section>; }

  const summary = await getAdminPartnerAccessSummary();
  return <PartnerInvitationAdminClient
    enabled={process.env.REWARDS_PARTNER_PROVISIONING_ENABLED === "true"}
    loadFailed={summary.state !== "ready"}
    counts={summary.state === "ready" ? summary.counts : []}
  />;
}
