"use client";

import { useActionState, useState } from "react";
import {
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
  const [createState, createAction, creating] = useActionState(provisionPartnerInvitation, initial);
  const [revokeState, revokeAction, revoking] = useActionState(revokePartnerInvitation, initial);
  const [copied, setCopied] = useState(false);
  return <div className="grid gap-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--brand-gold)]">Partner access</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">Invitation operations</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">Bind a confirmed Accqui account to one business with an exact owner, manager or read-only role. Every invitation is checked in both access systems.</p>
      </div>
      <span className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${enabled ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
        {enabled ? "Creation enabled" : "Creation disabled"}
      </span>
    </div>

    <section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold">Create partner invitation</h2>
      <p className="mt-2 text-sm text-[var(--brand-gray-admin)]">The person must sign up and confirm their email first. Use their Supabase user UUID; email is checked only as confirmation and delivery data.</p>
      <form action={createAction} className="mt-5 grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">User UUID<input required name="userId" className="rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Rewards partner UUID<input required name="partnerId" className="rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Confirmed account email<input required type="email" name="email" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Display name<input required name="displayName" maxLength={160} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-sm font-medium md:col-span-2">Portal role<select required name="role" defaultValue="manager" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="owner">Owner — full business and team control</option><option value="manager">Manager — edit profile, locations and offers</option><option value="readonly">Read only — view without editing</option></select><small className="font-normal text-slate-500">Use owner only for the person accountable for the business. Managers cannot manage other staff.</small></label>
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
          <div className="flex flex-wrap items-start justify-between gap-3"><div><strong className="text-sm">{item.status}</strong><p className="mt-1 font-mono text-xs text-slate-500">{item.id}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{item.role}</span></div>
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
