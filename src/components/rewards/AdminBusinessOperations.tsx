import { randomUUID } from "node:crypto";
import { AdminCommandButton } from "@/components/rewards/AdminCommandButton";
import { authorizeSuperAdmin } from "@/lib/admin/guards";
import { listAdminAudit, listAdminBusinesses } from "@/lib/rewards/web-admin-ops";
import { supabaseServer } from "@/lib/supabase/server";

async function adminToken(): Promise<string | null> {
  const auth = await authorizeSuperAdmin();
  if (!auth.ok) return null;
  const { data } = await (await supabaseServer()).auth.getSession();
  return data.session?.access_token && data.session.user.id === auth.ctx.userId ? data.session.access_token : null;
}

function Notice({ state }: { state: "forbidden" | "disabled" | "unavailable" | "no-session" }) {
  const copy = {
    forbidden: "Business operations need super-admin access plus an active Rewards operations membership for this login.",
    disabled: "Web business operations are switched off in this environment.",
    unavailable: "We couldn’t load businesses from the Rewards service. Nothing has changed—refresh to try again.",
    "no-session": "A current super-admin session is required.",
  }[state];
  return <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{copy}</p>;
}

export async function AdminBusinessOperations() {
  const token = await adminToken();
  if (!token) return <section className="mt-8"><h2 className="text-xl font-bold">Businesses</h2><Notice state="no-session" /></section>;
  const result = await listAdminBusinesses(token);
  const businesses = result.state === "ok" ? result.data : [];
  const visible = businesses.filter((item) => item.published).length;
  const ready = businesses.filter((item) => !item.published && item.ready).length;
  const blocked = businesses.filter((item) => !item.published && !item.ready).length;
  return (
    <section className="mt-8" aria-labelledby="admin-businesses-title">
      <div className="grid gap-3 sm:grid-cols-3" aria-label="Partner publication summary">
        {[
          ["Live", visible, "Visible in public rewards"],
          ["Ready", ready, "Can be published now"],
          ["Needs work", blocked, "Missing launch requirements"],
        ].map(([label, value, note]) => <article key={label} className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm">
          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--brand-gray-admin)]">{label}</span>
          <strong className="mt-2 block text-3xl tabular-nums text-[var(--brand-navy)]">{value}</strong>
          <small className="mt-1 block text-xs text-[var(--brand-gray-admin)]">{note}</small>
        </article>)}
      </div>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="admin-businesses-title" className="text-xl font-bold">Publication queue</h2>
          <p className="mt-1 max-w-3xl text-sm text-[var(--brand-gray-admin)]">A business reaches public discovery only after its profile, approved location and funded live offer are complete. Detailed offer terms remain inside member accounts.</p>
        </div>
        <a href="#new-partner" className="text-sm font-semibold text-[var(--brand-navy)] underline decoration-[var(--brand-gold)] underline-offset-4">Add a business</a>
      </div>
      {result.state !== "ok" ? <Notice state={result.state} /> : result.data.length === 0 ? (
        <div className="mt-4 rounded-[var(--radius-lg)] border border-dashed border-[var(--brand-navy)]/20 bg-white p-6">
          <h3 className="text-base font-bold text-[var(--brand-navy)]">Start with the first launch partner</h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">Create the business privately below. Its team can then complete the profile, location and offer before anything appears to renters.</p>
          <a href="#new-partner" className="mt-4 inline-flex rounded-xl bg-[var(--brand-navy)] px-4 py-2.5 text-sm font-semibold text-white">Create private business</a>
        </div>
      ) : (
        <div className="mt-4 grid gap-3">
          {result.data.map((item) => (
            <article key={item.id} className="grid gap-4 rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm md:grid-cols-[1fr_auto]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-base">{item.name}</strong>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{item.category}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.status === "active" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{item.status}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.published ? "bg-blue-50 text-blue-800" : "bg-slate-100 text-slate-700"}`}>{item.published ? "Visible to renters" : "Hidden"}</span>
                </div>
                <p className="mt-2 text-xs text-[var(--brand-gray-admin)]">{item.visibleLocationCount}/{item.locationCount} approved locations · {item.activeOfferCount} active offers · ID <code>{item.id}</code></p>
                {item.readinessIssues.length > 0 ? <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">{item.readinessIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : null}
              </div>
              <div className="grid content-start gap-2 md:w-56">
                {item.published
                  ? <AdminCommandButton type="catalogue.partner.hide" resourceId={item.id} label="Hide from renters" needsReason idempotencyKey={randomUUID()} />
                  : <AdminCommandButton type="catalogue.partner.publish" resourceId={item.id} label="Publish to renters" needsReason={false} disabled={!item.ready} idempotencyKey={randomUUID()} />}
                {item.status === "active"
                  ? <AdminCommandButton type="partner.suspend" resourceId={item.id} label="Suspend business" needsReason tone="danger" idempotencyKey={randomUUID()} />
                  : item.status === "suspended" ? <AdminCommandButton type="partner.reinstate" resourceId={item.id} label="Reinstate business" needsReason idempotencyKey={randomUUID()} /> : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export async function AdminAuditTrail() {
  const token = await adminToken();
  if (!token) return <Notice state="no-session" />;
  const result = await listAdminAudit(token);
  if (result.state !== "ok") return <Notice state={result.state} />;
  if (result.data.length === 0) return <p className="mt-4 text-sm">No operations recorded yet.</p>;
  return (
    <div className="mt-6 overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">Most recent Rewards operations</caption>
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]"><tr><th className="p-3">When</th><th className="p-3">Action</th><th className="p-3">Actor</th><th className="p-3">Outcome</th><th className="p-3">Reason</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {result.data.map((entry) => (
            <tr key={entry.id}>
              <td className="p-3 whitespace-nowrap">{new Date(entry.timestamp).toLocaleString("en-GB", { timeZone: "Europe/London" })}</td>
              <td className="p-3"><code>{entry.action}</code>{entry.resourceId ? <small className="block text-xs text-slate-500">{entry.resource} {entry.resourceId}</small> : null}</td>
              <td className="p-3">{entry.actorType}{entry.actorRole ? ` · ${entry.actorRole}` : ""}</td>
              <td className="p-3">{entry.outcome}</td>
              <td className="p-3">{entry.reason ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
