import { randomUUID } from "node:crypto";
import { ShieldCheck } from "lucide-react";
import { getCurrentRentEarningRule } from "@/lib/rewards/web-admin-ops";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { RentEarningRuleForm } from "@/components/rewards/RentEarningRuleForm";

function Notice({ children, danger = false }: { children: React.ReactNode; danger?: boolean }) {
  return (
    <p role={danger ? "alert" : "status"} className={`mt-5 rounded-xl border p-4 text-sm ${danger ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
      {children}
    </p>
  );
}

export async function RentEarningRulesAdmin() {
  try { await requireRewardsSuperAdmin(); } catch {
    return <Notice danger>This page is available only to the Accqui super admin.</Notice>;
  }
  let token: string;
  try { token = await rewardsApiBearerCredential(); } catch {
    return <Notice danger>A current super-admin session is required.</Notice>;
  }

  const result = await getCurrentRentEarningRule(token);
  if (result.state !== "ok") {
    const message = result.state === "forbidden"
      ? "Your login does not have active Rewards operations authority."
      : result.state === "disabled"
        ? "Rent earning-rule administration is switched off in this environment."
        : "The current earning rule could not be loaded. Nothing can be changed until it is available.";
    return <Notice danger>{message}</Notice>;
  }

  const rule = result.data;
  const effective = new Date(rule.effectiveAt).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/London",
  });
  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-[1.25fr_.75fr]">
      <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm" aria-labelledby="earning-rule-title">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--brand-gold)]">Super admin only</p>
            <h2 id="earning-rule-title" className="mt-2 text-xl font-bold">Rent points earning rule</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">
              Inspect the service’s earning parameters and monthly limit. Spending availability is governed separately by the active rewards policy.
            </p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800"><ShieldCheck size={15} /> Active version {rule.version}</span>
        </div>

        <dl className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-slate-50 p-4"><dt className="text-xs text-[var(--brand-gray-admin)]">Current rate</dt><dd className="mt-1 text-lg font-bold">{rule.pointsPerPound} point{rule.pointsPerPound === 1 ? "" : "s"} / £1</dd></div>
          <div className="rounded-xl bg-slate-50 p-4"><dt className="text-xs text-[var(--brand-gray-admin)]">Monthly maximum</dt><dd className="mt-1 text-lg font-bold">{rule.monthlyMaxPoints.toLocaleString("en-GB")} points</dd></div>
          <div className="rounded-xl bg-slate-50 p-4"><dt className="text-xs text-[var(--brand-gray-admin)]">Effective since</dt><dd className="mt-1 text-sm font-bold">{effective}</dd></div>
        </dl>

        <RentEarningRuleForm
          pointsPerPound={rule.pointsPerPound}
          monthlyMaxPoints={rule.monthlyMaxPoints}
          idempotencyKey={randomUUID()}
        />
      </section>

      <aside className="grid content-start gap-4">
        <section className="rounded-[var(--radius-lg)] bg-[var(--brand-navy)] p-6 text-white shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#aabfff]">Current service parameters</p>
          <p className="mt-4 text-3xl font-bold">{rule.pointsPerPound} point{rule.pointsPerPound === 1 ? "" : "s"} per £1</p>
          <p className="mt-2 text-sm text-white/80">Maximum {rule.monthlyMaxPoints.toLocaleString("en-GB")} points per renter for each eligible rent month. The active pilot and funding controls still apply.</p>
        </section>
        <section className="rounded-[var(--radius-lg)] border border-amber-200 bg-amber-50 p-5 text-amber-950">
          <h3 className="font-bold">Future awards only</h3>
          <p className="mt-2 text-sm leading-6">A saved change applies only to rent evidence verified after its effective time. Existing awards, balances and redemptions are never recalculated.</p>
        </section>
        <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm">
          <h3 className="font-bold">How the award is calculated</h3>
          <p className="mt-2 text-sm leading-6 text-[var(--brand-gray-admin)]">Verified rent × points per £1, rounded down to a whole point, then limited by the monthly maximum. The renter-club rollout removes the old lifetime pilot ceiling; the funded pool and one-award-per-rent-month checks remain.</p>
        </section>
      </aside>
    </div>
  );
}
