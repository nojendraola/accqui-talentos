"use client";

// /admin/team page client surface. Combines:
//   - Current team list (admins + super-admins)
//   - Invite-new-admin form (super-admin only)
//   - Pending + historical invites list with revoke / resend (super-admin only)
//
// Server fetches the data; this client component handles the actions +
// optimistic state for the form.

import { Fragment, useState, useTransition } from "react";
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

  // Per-row action status — flash banner per pending invite shows after
  // a resend/revoke completes. Keyed by invite id so multiple in-flight
  // actions can each report independently. "busy" renders neutral (no green
  // success treatment until the server action actually confirms).
  const [rowStatus, setRowStatus] = useState<
    Record<string, { kind: "ok" | "error" | "busy"; message: string } | undefined>
  >({});
  function setStatus(
    id: string,
    status: { kind: "ok" | "error" | "busy"; message: string } | undefined,
  ) {
    setRowStatus((prev) => ({ ...prev, [id]: status }));
  }

  function onRevoke(id: string, email: string) {
    if (!window.confirm(`Revoke the invite for ${email}? The link will no longer work.`)) return;
    setStatus(id, { kind: "busy", message: "Revoking…" });
    startTransition(async () => {
      const r = await revokeAdminInviteAction(id);
      if (r.ok) {
        // Row is about to disappear from "pending" after refresh — but the
        // refreshed list won't have a row for this id, so the message
        // attached to id won't render anyway. Set it for safety.
        setStatus(id, { kind: "ok", message: `Invite for ${email} revoked.` });
        router.refresh();
      } else {
        setStatus(id, { kind: "error", message: r.message });
      }
    });
  }

  function onResend(id: string, email: string) {
    if (!window.confirm(`Resend the invite to ${email}? A new email + new token will be sent; the old link stops working.`)) return;
    setStatus(id, { kind: "busy", message: "Sending…" });
    startTransition(async () => {
      const r = await resendAdminInviteAction(id);
      if (r.ok) {
        // After refresh the id changes (resend revokes the old + creates a
        // new row). The success message can't anchor to a row id anymore,
        // so promote it to the top-level inviteStatus banner instead.
        setInviteStatus({
          kind: "ok",
          message: `Fresh invite sent to ${email}.`,
        });
        setStatus(id, undefined);
        router.refresh();
      } else {
        setStatus(id, { kind: "error", message: r.message });
      }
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
            borderRadius: "var(--radius-card)",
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
                ...(inviteStatus.kind === "busy" ? btnDisabled : {}),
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
          borderRadius: "var(--radius-card)",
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
          <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={tableHeadRow}>
                <th scope="col" style={thStyle}>Email</th>
                <th scope="col" style={thStyle}>Name</th>
                <th scope="col" style={thStyle}>Role</th>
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
          </div>
        )}
      </section>

      {/* ── Pending invites ───────────────────────────────────────── */}
      <section
        style={{
          padding: 0,
          background: "white",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-card)",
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
          <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={tableHeadRow}>
                <th scope="col" style={thStyle}>Email</th>
                <th scope="col" style={thStyle}>Status</th>
                <th scope="col" style={thStyle}>Invited by</th>
                <th scope="col" style={thStyle}>Expires</th>
                {isSuperAdmin && <th scope="col" style={thStyle}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {pendingInvites.map((i) => {
                const rowBusy = rowStatus[i.id]?.kind === "busy";
                return (
                <Fragment key={i.id}>
                <tr style={{ borderTop: "1px solid var(--border)" }}>
                  <td style={tdMono}>{i.email}</td>
                  <td style={tdStyle}>
                    <StatusPill kind="pending" />
                  </td>
                  <td style={tdStyle}>{i.invited_by_email ?? "—"}</td>
                  <td style={tdStyle}>
                    {dateFmt.format(new Date(i.expires_at))}
                  </td>
                  {isSuperAdmin && (
                    <td style={tdStyle}>
                      <button
                        type="button"
                        onClick={() => onResend(i.id, i.email)}
                        disabled={rowBusy}
                        style={{ ...smallBtn, ...(rowBusy ? btnDisabled : {}) }}
                      >
                        Resend
                      </button>{" "}
                      <button
                        type="button"
                        onClick={() => onRevoke(i.id, i.email)}
                        disabled={rowBusy}
                        style={{
                          ...smallBtn,
                          color: "#b00020",
                          borderColor: "#b00020",
                          ...(rowBusy ? btnDisabled : {}),
                        }}
                      >
                        Revoke
                      </button>
                    </td>
                  )}
                </tr>
                {/* Per-row flash feedback during + after a resend/revoke
                    action. busy = neutral; only confirmed success is green. */}
                {rowStatus[i.id] && (
                  <tr>
                    <td
                      colSpan={isSuperAdmin ? 5 : 4}
                      style={{
                        padding: "10px 16px",
                        background:
                          rowStatus[i.id]?.kind === "ok"
                            ? "rgba(40, 167, 69, 0.06)"
                            : rowStatus[i.id]?.kind === "busy"
                              ? "rgba(12, 35, 72, 0.04)"
                              : "rgba(176, 0, 32, 0.06)",
                        color:
                          rowStatus[i.id]?.kind === "ok"
                            ? "#1d6e2c"
                            : rowStatus[i.id]?.kind === "busy"
                              ? "var(--brand-gray-admin)"
                              : "#b00020",
                        fontSize: 13,
                        fontWeight: 600,
                        borderTop: "1px solid var(--border)",
                      }}
                    >
                      {rowStatus[i.id]?.kind === "ok" ? "✓ " : ""}
                      {rowStatus[i.id]?.message}
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </section>

      {/* ── History ────────────────────────────────────────────────── */}
      {otherInvites.length > 0 && (
        <section
          style={{
            padding: 0,
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-card)",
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
          <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={tableHeadRow}>
                <th scope="col" style={thStyle}>Email</th>
                <th scope="col" style={thStyle}>Status</th>
                <th scope="col" style={thStyle}>When</th>
              </tr>
            </thead>
            <tbody>
              {otherInvites.map((i) => {
                let kind: "accepted" | "revoked" | "expired" = "expired";
                let when = i.expires_at;
                if (i.accepted_at) {
                  kind = "accepted";
                  when = i.accepted_at;
                } else if (i.revoked_at) {
                  kind = "revoked";
                  when = i.revoked_at;
                }
                return (
                  <tr
                    key={i.id}
                    style={{ borderTop: "1px solid var(--border)" }}
                  >
                    <td style={tdMono}>{i.email}</td>
                    <td style={tdStyle}>
                      <StatusPill kind={kind} />
                    </td>
                    <td style={tdStyle}>
                      {dateTimeFmt.format(new Date(when))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </section>
      )}
    </div>
  );
}

/** Coloured status pill for invites. Pending = amber, Accepted = green,
 *  Revoked = red, Expired = grey. */
function StatusPill({
  kind,
}: {
  kind: "pending" | "accepted" | "revoked" | "expired";
}) {
  const map: Record<
    typeof kind,
    { bg: string; fg: string; label: string; dot: string }
  > = {
    pending:  { bg: "rgba(255, 152, 0, 0.10)", fg: "#a16207", label: "Pending",  dot: "#f59e0b" },
    accepted: { bg: "rgba(40, 167, 69, 0.10)", fg: "#1d6e2c", label: "Accepted", dot: "#22c55e" },
    revoked:  { bg: "rgba(176, 0, 32, 0.08)",  fg: "#b00020", label: "Revoked",  dot: "#b00020" },
    expired:  { bg: "rgba(12, 35, 72, 0.06)",  fg: "#475569", label: "Expired",  dot: "#94a3b8" },
  };
  const m = map[kind];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "2px 10px",
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        borderRadius: 999,
        background: m.bg,
        color: m.fg,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          display: "inline-block",
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: m.dot,
        }}
      />
      {m.label}
    </span>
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

// Dashboard-matching date formats: "4 Jun 2026" for dates, "4 Jun 2026, 14:32"
// (no seconds) for history timestamps — consistent + faster to scan than the
// previous numeric dd/mm/yyyy.
const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const thStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "10px 16px",
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--brand-gray-admin)",
  whiteSpace: "nowrap",
};
const tdStyle: React.CSSProperties = {
  padding: "12px 16px",
  fontSize: 14,
  color: "var(--brand-ink-admin)",
  whiteSpace: "nowrap",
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
// Spread into any button's style while it is disabled.
const btnDisabled: React.CSSProperties = {
  opacity: 0.55,
  cursor: "not-allowed",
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
