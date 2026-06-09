"use client";

// /admin/team page client surface. Combines:
//   - Current team list (admins + super-admins)
//   - Invite-new-admin form (super-admin only)
//   - Pending + historical invites list with revoke / resend (super-admin only)
//
// Server fetches the data; this client component handles the actions +
// optimistic state for the form.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createAdminInviteAction,
  revokeAdminInviteAction,
  resendAdminInviteAction,
  type TeamMemberRow,
  type InviteRow,
  type InviteResult,
} from "@/app/admin/team/actions";

interface Props {
  team: TeamMemberRow[];
  invites: InviteRow[];
  isSuperAdmin: boolean;
}

type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

export function TeamPanel({ team, invites, isSuperAdmin }: Props) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [inviteStatus, setInviteStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function applyStatus(r: InviteResult, setter: (s: Status) => void) {
    setter(r.ok ? { kind: "ok", message: r.message } : { kind: "error", message: r.message });
  }

  function onInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inviteStatus.kind === "busy") return;
    setInviteStatus({ kind: "busy" });
    startTransition(async () => {
      const r = await createAdminInviteAction(email.trim().toLowerCase());
      applyStatus(r, setInviteStatus);
      if (r.ok) {
        setEmail("");
        router.refresh();
      }
    });
  }

  function onRevoke(id: string) {
    if (!window.confirm("Revoke this invite? The link will no longer work.")) return;
    startTransition(async () => {
      const r = await revokeAdminInviteAction(id);
      if (r.ok) router.refresh();
      else window.alert(r.message);
    });
  }

  function onResend(id: string) {
    if (!window.confirm("Resend this invite? A new email + new token will be sent; the old link stops working.")) return;
    startTransition(async () => {
      const r = await resendAdminInviteAction(id);
      if (r.ok) router.refresh();
      else window.alert(r.message);
    });
  }

  // Capture "now" into useState's lazy initializer so React's purity rule
  // doesn't flag Date.now() being called during render. This is the same
  // pattern Step1BasicInfo uses for its OTP cooldown counter. The value
  // is stable for the lifetime of this component instance, which is fine
  // — invites lists are short-lived (page is server-fetched on each load).
  const [renderedAt] = useState<number>(() => Date.now());
  const pendingInvites = invites.filter(
    (i) =>
      !i.accepted_at &&
      !i.revoked_at &&
      new Date(i.expires_at).getTime() > renderedAt,
  );
  const otherInvites = invites.filter((i) => !pendingInvites.includes(i));

  return (
    <div style={{ display: "grid", gap: 24 }}>
      {/* ── Invite form (super-admin only) ──────────────────────────── */}
      {isSuperAdmin && (
        <section
          style={{
            padding: 22,
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: 16,
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 700,
              color: "var(--brand-ink-admin)",
            }}
          >
            Invite an admin
          </h2>
          <p
            style={{
              margin: "6px 0 14px",
              fontSize: 13,
              color: "var(--brand-gray-admin)",
            }}
          >
            They&apos;ll receive an email with a 7-day, one-time-use link to
            sign up and accept. After acceptance, their role is promoted to
            admin automatically.
          </p>
          <form
            onSubmit={onInvite}
            style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
          >
            <input
              type="email"
              required
              placeholder="them@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={inviteStatus.kind === "busy"}
              style={{
                flex: "1 1 240px",
                padding: "10px 12px",
                fontSize: 14,
                fontFamily: "inherit",
                background: "white",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-md)",
                color: "var(--brand-ink-admin)",
              }}
            />
            <button
              type="submit"
              disabled={inviteStatus.kind === "busy"}
              style={{
                padding: "10px 18px",
                fontSize: 14,
                fontWeight: 600,
                background: "var(--brand-navy)",
                color: "white",
                border: "1px solid var(--brand-navy)",
                borderRadius: "var(--radius-md)",
                cursor: "pointer",
              }}
            >
              {inviteStatus.kind === "busy" ? "Sending…" : "Send invite"}
            </button>
          </form>
          {inviteStatus.kind === "error" && (
            <p role="alert" style={alertError}>
              {inviteStatus.message}
            </p>
          )}
          {inviteStatus.kind === "ok" && (
            <p role="status" aria-live="polite" style={alertOk}>
              ✓ {inviteStatus.message}
            </p>
          )}
        </section>
      )}

      {/* ── Team list ─────────────────────────────────────────────── */}
      <section
        style={{
          padding: 0,
          background: "white",
          border: "1px solid var(--border)",
          borderRadius: 16,
          overflow: "hidden",
        }}
      >
        <header
          style={{
            padding: "18px 22px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 700,
              color: "var(--brand-ink-admin)",
            }}
          >
            Current team ({team.length})
          </h2>
        </header>
        {team.length === 0 ? (
          <p style={emptyText}>No admins yet.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={tableHeadRow}>
                <th style={thStyle}>Email</th>
                <th style={thStyle}>Name</th>
                <th style={thStyle}>Role</th>
              </tr>
            </thead>
            <tbody>
              {team.map((m) => (
                <tr
                  key={m.id}
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <td style={tdMono}>{m.email}</td>
                  <td style={tdStyle}>{m.full_name ?? "—"}</td>
                  <td style={tdStyle}>
                    <RolePill role={m.role} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Pending invites ───────────────────────────────────────── */}
      <section
        style={{
          padding: 0,
          background: "white",
          border: "1px solid var(--border)",
          borderRadius: 16,
          overflow: "hidden",
        }}
      >
        <header
          style={{
            padding: "18px 22px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 700,
              color: "var(--brand-ink-admin)",
            }}
          >
            Pending invites ({pendingInvites.length})
          </h2>
        </header>
        {pendingInvites.length === 0 ? (
          <p style={emptyText}>No invites in flight.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={tableHeadRow}>
                <th style={thStyle}>Email</th>
                <th style={thStyle}>Invited by</th>
                <th style={thStyle}>Expires</th>
                {isSuperAdmin && <th style={thStyle}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {pendingInvites.map((i) => (
                <tr
                  key={i.id}
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <td style={tdMono}>{i.email}</td>
                  <td style={tdStyle}>{i.invited_by_email ?? "—"}</td>
                  <td style={tdStyle}>
                    {new Date(i.expires_at).toLocaleDateString("en-GB")}
                  </td>
                  {isSuperAdmin && (
                    <td style={tdStyle}>
                      <button
                        type="button"
                        onClick={() => onResend(i.id)}
                        style={smallBtn}
                      >
                        Resend
                      </button>{" "}
                      <button
                        type="button"
                        onClick={() => onRevoke(i.id)}
                        style={{ ...smallBtn, color: "#b00020", borderColor: "#b00020" }}
                      >
                        Revoke
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ── History ────────────────────────────────────────────────── */}
      {otherInvites.length > 0 && (
        <section
          style={{
            padding: 0,
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: 16,
            overflow: "hidden",
          }}
        >
          <header
            style={{
              padding: "18px 22px",
              borderBottom: "1px solid var(--border)",
            }}
          >
            <h2
              style={{
                margin: 0,
                fontSize: 16,
                fontWeight: 700,
                color: "var(--brand-ink-admin)",
              }}
            >
              History
            </h2>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: 12,
                color: "var(--brand-gray-admin)",
              }}
            >
              Accepted, revoked, or expired invites.
            </p>
          </header>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={tableHeadRow}>
                <th style={thStyle}>Email</th>
                <th style={thStyle}>Status</th>
                <th style={thStyle}>When</th>
              </tr>
            </thead>
            <tbody>
              {otherInvites.map((i) => {
                let status = "Expired";
                let when = i.expires_at;
                if (i.accepted_at) {
                  status = "Accepted";
                  when = i.accepted_at;
                } else if (i.revoked_at) {
                  status = "Revoked";
                  when = i.revoked_at;
                }
                return (
                  <tr
                    key={i.id}
                    style={{ borderTop: "1px solid var(--border)" }}
                  >
                    <td style={tdMono}>{i.email}</td>
                    <td style={tdStyle}>{status}</td>
                    <td style={tdStyle}>
                      {new Date(when).toLocaleString("en-GB")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

function RolePill({ role }: { role: string }) {
  const isSuper = role === "super_admin";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 10px",
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: "0.14em",
        textTransform: "uppercase",
        borderRadius: 999,
        background: isSuper ? "rgba(45, 91, 255, 0.10)" : "rgba(12,35,72,0.06)",
        color: isSuper ? "#1c4ee0" : "var(--brand-gray-admin)",
      }}
    >
      {isSuper ? "Super admin" : "Admin"}
    </span>
  );
}

const thStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "10px 16px",
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--brand-gray-admin)",
};
const tdStyle: React.CSSProperties = {
  padding: "12px 16px",
  fontSize: 14,
  color: "var(--brand-ink-admin)",
};
const tdMono: React.CSSProperties = {
  ...tdStyle,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 13,
};
const tableHeadRow: React.CSSProperties = {
  background: "rgba(12,35,72,0.04)",
};
const smallBtn: React.CSSProperties = {
  padding: "6px 12px",
  fontSize: 12,
  fontWeight: 600,
  background: "white",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-sm, 6px)",
  cursor: "pointer",
  color: "var(--brand-ink-admin)",
};
const emptyText: React.CSSProperties = {
  margin: 0,
  padding: 22,
  color: "var(--brand-gray-admin)",
  fontSize: 14,
};
const alertError: React.CSSProperties = {
  margin: "12px 0 0",
  padding: "10px 14px",
  background: "rgba(176, 0, 32, 0.08)",
  border: "1px solid rgba(176, 0, 32, 0.3)",
  borderRadius: 8,
  color: "#b00020",
  fontSize: 13,
  fontWeight: 600,
};
const alertOk: React.CSSProperties = {
  margin: "12px 0 0",
  padding: "10px 14px",
  background: "rgba(40, 167, 69, 0.08)",
  border: "1px solid rgba(40, 167, 69, 0.3)",
  borderRadius: 8,
  color: "#1d6e2c",
  fontSize: 13,
  fontWeight: 600,
};
