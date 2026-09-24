import { randomUUID } from "node:crypto";
import { ShieldCheck } from "lucide-react";
import { authorizeSuperAdmin } from "@/lib/admin/guards";
import { getCurrentRentEarningRule } from "@/lib/rewards/web-admin-ops";
import { supabaseServer } from "@/lib/supabase/server";
import { RentEarningRuleForm } from "@/components/rewards/RentEarningRuleForm";

function Notice({ children, danger = false }: { children: React.ReactNode; danger?: boolean }) {
  return (
    <p role={danger ? "alert" : "status"} className={`mt-5 rounded-xl border p-4 text-sm ${danger ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
      {children}
    </p>
  );
}

export async function RentEarningRulesAdmin() {
  const auth = await authorizeSuperAdmin();
  if (!auth.ok) {
    return <Notice danger>This page is available only to the Accqui super admin.</Notice>;
  }

  const { data } = await (await supabaseServer()).auth.getSession();
  const token = data.session?.user.id === auth.ctx.userId ? data.session.access_token : null;
  if (!token) return <Notice danger>A current super-admin session is required.</Notice>;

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
              Decide how verified rent converts into instantly spendable Accqui Points, with a hard monthly limit for each renter.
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
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--brand-gold)]">Launch default</p>
          <p className="mt-4 text-3xl font-bold">1 point per £1</p>
          <p className="mt-2 text-sm text-white/70">Maximum 1,500 points per renter for each verified rent month.</p>
        </section>
        <section className="rounded-[var(--radius-lg)] border border-amber-200 bg-amber-50 p-5 text-amber-950">
          <h3 className="font-bold">Future awards only</h3>
          <p className="mt-2 text-sm leading-6">A saved change applies only to rent evidence verified after its effective time. Existing awards, balances and redemptions are never recalculated.</p>
        </section>
        <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm">
          <h3 className="font-bold">How the award is calculated</h3>
          <p className="mt-2 text-sm leading-6 text-[var(--brand-gray-admin)]">Verified rent × points per £1, rounded down to a whole point, then limited by the monthly maximum. The separate 3,000-point lifetime pilot ceiling remains active.</p>
        </section>
      </aside>
    </div>
  );
}
