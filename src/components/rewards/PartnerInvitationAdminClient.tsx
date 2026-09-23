"use client";

import { useActionState, useState } from "react";
import {
  provisionPartnerBusiness,
  provisionPartnerInvitation,
  revokePartnerInvitation,
  type PartnerInvitationAdminState,
} from "@/app/admin/rewards/partners/actions";

type Invitation = {
  id: string;
  userId: string;
  partnerId: string;
  role: string;
  status: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
};

const initial: PartnerInvitationAdminState = { ok: false, code: "idle", message: "" };

function StateMessage({ state }: { state: PartnerInvitationAdminState }) {
  if (!state.message) return null;
  return <p className={`rounded-xl px-4 py-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`} role="status">
    {state.message}
  </p>;
}

export function PartnerInvitationAdminClient({ enabled, loadFailed, invitations }: {
  enabled: boolean;
  loadFailed: boolean;
  invitations: Invitation[];
}) {
  const [businessState, businessAction, provisioningBusiness] = useActionState(provisionPartnerBusiness, initial);
  const [createState, createAction, creating] = useActionState(provisionPartnerInvitation, initial);
  const [revokeState, revokeAction, revoking] = useActionState(revokePartnerInvitation, initial);
  const [copied, setCopied] = useState(false);
  return <div className="mt-10 grid gap-6 border-t border-[var(--brand-navy)]/10 pt-10" id="new-partner">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--brand-gold)]">Partner access</p>
        <h2 className="mt-2 text-2xl font-bold tracking-tight">Set up a new partner</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">Bind a confirmed Accqui account to one business. Every invitation receives the same editable business access and is checked in both access systems.</p>
      </div>
      <span className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${enabled ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
        {enabled ? "Creation enabled" : "Creation disabled"}
      </span>
    </div>

    <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-gold)]">Step 1</p><h2 className="mt-1 text-lg font-bold">Create a private business</h2></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">Accqui staff only</span></div>
      <p className="mt-2 text-sm text-[var(--brand-gray-admin)]">Create the business and its first branch. It remains hidden from member discovery and creates no user access, offer, points or funding.</p>
      <form action={businessAction} className="mt-5 grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">Legal business name<input required name="legalName" maxLength={200} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Display name<input required name="businessDisplayName" maxLength={200} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Category<input required name="category" maxLength={120} placeholder="Food & Drink" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Brand colour<input required name="brandTint" defaultValue="#102A43" pattern="#[0-9A-Fa-f]{6}" className="rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium md:col-span-2">Customer description<textarea required name="description" minLength={20} maxLength={1000} rows={3} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium md:col-span-2">Discovery tags<input required name="tags" placeholder="local, student-friendly, brunch" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /><small className="font-normal text-slate-500">Comma-separated; up to 20 tags.</small></label>
        <div className="md:col-span-2 mt-2 border-t border-slate-100 pt-4"><h3 className="text-sm font-bold">First location</h3></div>
        <label className="grid gap-1.5 text-sm font-medium">Location name<input required name="locationName" maxLength={200} placeholder="Main branch" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Postcode<input required name="postcode" maxLength={12} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm uppercase" /></label>
        <label className="grid gap-1.5 text-sm font-medium md:col-span-2">Address<input required name="address" maxLength={500} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Latitude<input required name="latitude" type="number" min="-90" max="90" step="any" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Longitude<input required name="longitude" type="number" min="-180" max="180" step="any" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <div className="md:col-span-2"><button disabled={!enabled || provisioningBusiness} className="rounded-xl bg-[var(--brand-navy)] px-5 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45" type="submit">{provisioningBusiness ? "Creating private business…" : "Create private business"}</button></div>
      </form>
      <div className="mt-4"><StateMessage state={businessState} /></div>
      {businessState.partnerId && <div className="mt-4 grid gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm"><span><strong>Business UUID:</strong> <code className="break-all">{businessState.partnerId}</code></span><span><strong>Location UUID:</strong> <code className="break-all">{businessState.locationId}</code></span></div>}
    </section>

    <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-gold)]">Step 2</p><h2 className="mt-1 text-lg font-bold">Create Business-access invitation</h2>
      <p className="mt-2 text-sm text-[var(--brand-gray-admin)]">The person must sign up and confirm their email first. Use their Supabase user UUID; email is checked only as confirmation and delivery data.</p>
      <form action={createAction} className="mt-5 grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">User UUID<input required name="userId" className="rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Rewards partner UUID<input key={businessState.partnerId ?? "manual"} required name="partnerId" defaultValue={businessState.partnerId ?? ""} className="rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Confirmed account email<input required type="email" name="email" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Display name<input required name="displayName" maxLength={160} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm md:col-span-2"><strong>Business access</strong><p className="mt-1 text-slate-600">The account can edit the business profile, locations and offers. V1 uses one access level for every business.</p></div>
        <div className="md:col-span-2"><button disabled={!enabled || creating} className="rounded-xl bg-[var(--brand-navy)] px-5 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45" type="submit">
          {creating ? "Binding both systems…" : "Create secure invitation"}
        </button></div>
      </form>
      <div className="mt-4"><StateMessage state={createState} /></div>
      {createState.invitationUrl && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Copy once</p>
        <p className="mt-2 break-all font-mono text-xs text-emerald-950">{createState.invitationUrl}</p>
        <button type="button" className="mt-3 rounded-lg bg-emerald-900 px-4 py-2 text-sm font-semibold text-white" onClick={async () => {
          await navigator.clipboard.writeText(createState.invitationUrl!); setCopied(true);
        }}>{copied ? "Copied" : "Copy invitation link"}</button>
      </div>}
    </section>

    <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm">
      <div className="flex items-center justify-between gap-4"><div><h2 className="text-lg font-bold">Recent invitations</h2><p className="mt-1 text-sm text-[var(--brand-gray-admin)]">Revocation remains available even when creation is switched off.</p></div><span className="text-xs text-slate-500">{invitations.length} shown</span></div>
      {loadFailed ? <p className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-900">Invitation records could not be loaded.</p> : invitations.length === 0 ? <p className="mt-5 text-sm text-slate-500">No invitations have been created.</p> : <div className="mt-5 grid gap-3">
        {invitations.map((item) => <article key={item.id} className="rounded-xl border border-slate-100 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><strong className="text-sm">{item.status}</strong><p className="mt-1 font-mono text-xs text-slate-500">{item.id}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">Business access</span></div>
          <dl className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2"><div><dt className="font-semibold">User</dt><dd className="break-all font-mono">{item.userId}</dd></div><div><dt className="font-semibold">Partner</dt><dd className="break-all font-mono">{item.partnerId}</dd></div><div><dt className="font-semibold">Expires</dt><dd>{new Date(item.expiresAt).toLocaleString()}</dd></div><div><dt className="font-semibold">Lifecycle</dt><dd>{item.revokedAt ? "Revoked" : item.acceptedAt ? "Accepted" : "Awaiting acceptance"}</dd></div></dl>
          {item.status !== "revoked" && <form action={revokeAction} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input type="hidden" name="invitationId" value={item.id} /><input type="hidden" name="userId" value={item.userId} /><input type="hidden" name="partnerId" value={item.partnerId} /><input type="hidden" name="role" value={item.role} />
            <input required name="reason" minLength={3} maxLength={1000} placeholder="Reason for revocation" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            <button disabled={revoking} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-45">Revoke access</button>
          </form>}
        </article>)}
      </div>}
      <div className="mt-4"><StateMessage state={revokeState} /></div>
    </section>
  </div>;
}
