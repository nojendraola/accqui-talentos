"use client";

// Invite a housemate.
//
// ── THE LINK IS SHOWN ONCE ─────────────────────────────────────────────────
// `inviteOccupant` returns the plaintext token exactly once; only its salted
// hash is stored. So this component holds the only copy that will ever exist,
// and it says so. If the inviter navigates away without sending it, the honest
// remedy is to withdraw and re-invite — not for us to keep a retrievable copy
// of a credential that grants standing at somebody's home.
//
// ── WHY EMAIL AND A LINK, NOT EMAIL ALONE ──────────────────────────────────
// The invitation is bound to the email at mint time, which is what stops a
// forwarded link becoming an open door. But housemates are reached on WhatsApp,
// not by email, so the link is what actually travels. Both, deliberately.

import { useCallback, useEffect, useState } from "react";
import { PlayButton } from "@/components/ui/play/PlayButton";
import { inviteOccupant } from "@/app/property/property-actions";
import {
  listPendingInvites,
  revokePropertyInvitation,
} from "@/app/property/invite-actions";
import {
  formatInviteExpiry,
  inviteShareText,
  type PendingInvite,
} from "@/lib/property/invites";

interface Props {
  propertyId: string;
  /** Rendering only — every action re-checks manage authority server-side. */
  canManage: boolean;
}

export function InviteHousemates({ propertyId, canManage }: Props) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState<PendingInvite[]>([]);

  const refresh = useCallback(async () => {
    setPending(await listPendingInvites(propertyId));
  }, [propertyId]);

  // Guarded against a stale write: opening and closing quickly must not let an
  // earlier fetch land on top of a later one. Same pattern as the AI panel.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void (async () => {
      const next = await listPendingInvites(propertyId);
      if (alive) setPending(next);
    })();
    return () => { alive = false; };
  }, [open, propertyId]);

  if (!canManage) return null;

  const send = async () => {
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      const res = await inviteOccupant({ propertyId, email });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      // The one and only time this value exists outside the invitee's inbox.
      setLink(`${window.location.origin}/property/join/${res.data.token}`);
      setEmail("");
      await refresh();
    } catch (err) {
      // A rejected action — a module that fails to load, a stale bundle after a
      // deploy — never reaches the `!res.ok` branch. Without this the button
      // would spin and say nothing, which is how a live diagnosis gets lost.
      console.error("[invite] failed:", err);
      setError(
        "Something went wrong sending that invitation. It's not something you did — please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    const res = await revokePropertyInvitation(propertyId, id);
    if (!res.ok && res.message) setError(res.message);
    await refresh();
  };

  const copy = async () => {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="mi-invite">
      {!open ? (
        <PlayButton variant="ghost" size="small" onClick={() => setOpen(true)}>
          Invite a housemate
        </PlayButton>
      ) : (
        <div className="mi-invite__panel">
          <h3 className="mi-invite__h3">Invite a housemate</h3>
          <p className="mi-invite__hint">
            They&apos;ll be able to document shared rooms with you. Their own
            room stays private to them, and yours stays private to you.
          </p>

          {error && (
            <p role="alert" className="mi-invite__error">
              {error}
            </p>
          )}

          <label className="mi-field">
            <span className="mi-field__label">Their email</span>
            <input
              type="email"
              className="mi-field__input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="email"
              aria-invalid={error !== null}
            />
          </label>

          <div className="mi-invite__actions">
            <PlayButton onClick={send} disabled={busy || email.trim() === ""}>
              {busy ? "Creating…" : "Create invite link"}
            </PlayButton>
            <PlayButton variant="ghost" onClick={() => setOpen(false)}>
              Done
            </PlayButton>
          </div>

          {link && (
            <div className="mi-invite__link" role="status">
              <p className="mi-invite__link-note">
                <strong>Send this now.</strong> We only show it once — we keep a
                one-way hash, never the link itself.
              </p>
              <code className="mi-invite__link-value">{link}</code>
              <div className="mi-invite__actions">
                <PlayButton size="small" onClick={copy}>
                  {copied ? "Copied" : "Copy link"}
                </PlayButton>
                <a
                  className="play-btn play-btn-ghost play-btn--sm"
                  href={`https://wa.me/?text=${encodeURIComponent(inviteShareText(link))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Send on WhatsApp
                </a>
              </div>
            </div>
          )}

          {pending.length > 0 && (
            <div className="mi-invite__pending">
              <h4 className="mi-invite__h4">Waiting to join</h4>
              <ul className="mi-invite__list">
                {pending.map((i) => (
                  <li key={i.id} className="mi-invite__item">
                    <span>
                      {i.invitedEmail}
                      <span className="mi-invite__meta">
                        {" "}
                        · until {formatInviteExpiry(i.expiresAt)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="mi-invite__revoke"
                      onClick={() => revoke(i.id)}
                    >
                      Withdraw invite for {i.invitedEmail}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
