"use client";

// /admin/beta-cohort client surface (TeamPanel pattern). Two sections:
//   1. Invite form — free email entry, plus an optional picker over Leeds
//      waitlist members who don't have a live invite yet.
//   2. Invites list — pending / accepted / revoked / expired pills, invited +
//      accepted dates, and resend / revoke with the house confirm pattern.
//
// Server fetches the data; this component owns the action calls and the
// per-row status flashes. Every admin can act (the actions gate on
// requireAdmin), so there is no role-based hiding here.

import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createBetaInvite,
  resendBetaInvite,
  revokeBetaInvite,
  type BetaInviteListRow,
  type BetaInviteResult,
  type WaitlistCandidate,
} from "@/app/admin/beta-cohort/actions";

interface Props {
  invites: BetaInviteListRow[];
  waitlistCandidates: WaitlistCandidate[];
}

type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

type InviteState = "pending" | "accepted" | "revoked" | "expired";

export function BetaCohortPanel({ invites, waitlistCandidates }: Props) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  // Set when the email came from the waitlist picker, so the invite row links
  // back to the waitlist entry. Cleared the moment the email is hand-edited.
  const [waitlistId, setWaitlistId] = useState<string | null>(null);
  const [inviteStatus, setInviteStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function onPickFromWaitlist(id: string) {
    if (!id) {
      setWaitlistId(null);
      return;
    }
    const candidate = waitlistCandidates.find((c) => c.id === id);
    if (candidate) {
      setEmail(candidate.email);
      setWaitlistId(candidate.id);
    }
  }

  function onInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inviteStatus.kind === "busy") return;
    setInviteStatus({ kind: "busy" });
    startTransition(async () => {
      const r = await createBetaInvite(email.trim().toLowerCase(), waitlistId);
      applyStatus(r, setInviteStatus);
      if (r.ok) {
        setEmail("");
        setWaitlistId(null);
        router.refresh();
      }
    });
  }

  function applyStatus(r: BetaInviteResult, setter: (s: Status) => void) {
    setter(
      r.ok
        ? { kind: "ok", message: r.message }
        : { kind: "error", message: r.message },
    );
  }

  // Per-row action status — flash banner shows after a resend/revoke
  // completes. Keyed by invite id; "busy" renders neutral (no green until the
  // server action actually confirms).
  const [rowStatus, setRowStatus] = useState<
    Record<string, { kind: "ok" | "error" | "busy"; message: string } | undefined>
  >({});
  function setStatus(
    id: string,
    status: { kind: "ok" | "error" | "busy"; message: string } | undefined,
  ) {
    setRowStatus((prev) => ({ ...prev, [id]: status }));
  }

  function onResend(id: string, inviteEmail: string) {
    if (
      !window.confirm(
        `Resend the invite to ${inviteEmail}? A new email + new token will be sent; the old link stops working.`,
      )
    )
      return;
    setStatus(id, { kind: "busy", message: "Sending…" });
    startTransition(async () => {
      const r = await resendBetaInvite(id);
      if (r.ok) {
        // After refresh the id changes (resend revokes the old row + creates
        // a new one), so promote the success message to the top banner.
        setInviteStatus({
          kind: "ok",
          message: `Fresh invite sent to ${inviteEmail}.`,
        });
        setStatus(id, undefined);
        router.refresh();
      } else {
        setStatus(id, { kind: "error", message: r.message });
      }
    });
  }

  function onRevoke(id: string, inviteEmail: string) {
    if (
      !window.confirm(
        `Revoke the invite for ${inviteEmail}? The link will no longer work.`,
      )
    )
      return;
    setStatus(id, { kind: "busy", message: "Revoking…" });
    startTransition(async () => {
      const r = await revokeBetaInvite(id);
      if (r.ok) {
        setStatus(id, { kind: "ok", message: `Invite for ${inviteEmail} revoked.` });
        router.refresh();
      } else {
        setStatus(id, { kind: "error", message: r.message });
      }
    });
  }

  // Capture "now" in useState's lazy initializer so the purity rule doesn't
  // flag Date.now() during render (TeamPanel pattern). Stable per mount —
  // fine, the list is server-fetched fresh on every page load.
  const [renderedAt] = useState<number>(() => Date.now());

  function inviteState(i: BetaInviteListRow): InviteState {
    if (i.accepted_at) return "accepted";
    if (i.revoked_at) return "revoked";
    if (new Date(i.expires_at).getTime() <= renderedAt) return "expired";
    return "pending";
  }

  return (
    <div style={{ display: "grid", gap: 24 }}>
      {/* ── Invite form ─────────────────────────────────────────────── */}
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
          Invite to the beta
        </h2>
        <p
          style={{
            margin: "6px 0 14px",
            fontSize: 13,
            color: "var(--brand-gray-admin)",
          }}
        >
          They&apos;ll receive an email with a 14-day, one-time-use link to
          accept their place and start a move-in record.
        </p>
        <form onSubmit={onInvite} style={{ display: "grid", gap: 12 }}>
          {waitlistCandidates.length > 0 && (
            <div style={{ display: "grid", gap: 4 }}>
              <label htmlFor="beta-waitlist-pick" style={labelStyle}>
                From the Leeds waitlist ({waitlistCandidates.length} not yet
                invited)
              </label>
              <select
                id="beta-waitlist-pick"
                value={waitlistId ?? ""}
                onChange={(e) => onPickFromWaitlist(e.target.value)}
                disabled={inviteStatus.kind === "busy"}
                style={inputStyle}
              >
                <option value="">— pick someone, or type an email below —</option>
                {waitlistCandidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.email} · joined {dateFmt.format(new Date(c.created_at))}
                  </option>
                ))}
              </select>
            </div>
          )}
          {waitlistCandidates.length === 0 && (
            <p
              style={{
                margin: 0,
                fontSize: 13,
                color: "var(--brand-gray-admin)",
              }}
            >
              No Leeds waitlist members are waiting for an invite — everyone
              with a Leeds signup already has a live one.
            </p>
          )}
          <div style={{ display: "grid", gap: 4 }}>
            <label htmlFor="beta-invite-email" style={labelStyle}>
              Email address
            </label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                id="beta-invite-email"
                type="email"
                required
                placeholder="them@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  // Hand-edited email no longer matches the picked waitlist
                  // row — drop the link rather than record a wrong one.
                  setWaitlistId(null);
                }}
                disabled={inviteStatus.kind === "busy"}
                style={{ ...inputStyle, flex: "1 1 240px" }}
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
            </div>
          </div>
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

      {/* ── Invites list ────────────────────────────────────────────── */}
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
            Invites ({invites.length})
          </h2>
        </header>
        {invites.length === 0 ? (
          <p style={emptyText}>
            No invites yet. The first one you send will appear here.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={tableHeadRow}>
                  <th scope="col" style={thStyle}>Email</th>
                  <th scope="col" style={thStyle}>Status</th>
                  <th scope="col" style={thStyle}>Invited</th>
                  <th scope="col" style={thStyle}>Accepted</th>
                  <th scope="col" style={thStyle}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {invites.map((i) => {
                  const state = inviteState(i);
                  // Resend works for pending AND expired (a fresh token is
                  // exactly what an expired invite needs); revoke only makes
                  // sense while the link could still be used.
                  const canResend = state === "pending" || state === "expired";
                  const canRevoke = state === "pending";
                  const rowBusy = rowStatus[i.id]?.kind === "busy";
                  return (
                    <Fragment key={i.id}>
                      <tr style={{ borderTop: "1px solid var(--border)" }}>
                        <td style={tdMono}>{i.email}</td>
                        <td style={tdStyle}>
                          <StatusPill kind={state} />
                        </td>
                        <td style={tdStyle}>
                          {dateFmt.format(new Date(i.created_at))}
                        </td>
                        <td style={tdStyle}>
                          {i.accepted_at
                            ? dateFmt.format(new Date(i.accepted_at))
                            : "—"}
                        </td>
                        <td style={tdStyle}>
                          {canResend && (
                            <button
                              type="button"
                              onClick={() => onResend(i.id, i.email)}
                              disabled={rowBusy}
                              style={{ ...smallBtn, ...(rowBusy ? btnDisabled : {}) }}
                            >
                              Resend
                            </button>
                          )}{" "}
                          {canRevoke && (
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
                          )}
                          {!canResend && !canRevoke && "—"}
                        </td>
                      </tr>
                      {/* Per-row flash feedback during + after an action.
                          busy = neutral; only confirmed success is green. */}
                      {rowStatus[i.id] && (
                        <tr>
                          <td
                            colSpan={5}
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
    </div>
  );
}

/** Coloured status pill for invites — same palette as TeamPanel's. */
function StatusPill({ kind }: { kind: InviteState }) {
  const map: Record<
    InviteState,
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

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const labelStyle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "var(--brand-ink-admin)",
};
// 16px font keeps mobile browsers from zooming the form on focus.
const inputStyle: React.CSSProperties = {
  padding: "10px 12px",
  fontSize: 16,
  fontFamily: "inherit",
  background: "white",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-md)",
  color: "var(--brand-ink-admin)",
};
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
