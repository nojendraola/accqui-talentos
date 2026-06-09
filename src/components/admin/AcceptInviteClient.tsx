"use client";

// Client wrapper for the Accept button on /accept-invite/<token>.
// Keeps the parent page as a Server Component (auth-aware) while letting
// the button drive a Server Action with status feedback.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptAdminInviteAction } from "@/app/admin/team/actions";

interface Props {
  token: string;
}

type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

export function AcceptInviteClient({ token }: Props) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function onAccept() {
    if (status.kind === "busy") return;
    setStatus({ kind: "busy" });
    startTransition(async () => {
      const r = await acceptAdminInviteAction(token);
      if (r.ok) {
        setStatus({ kind: "ok", message: r.message });
        router.refresh();
        setTimeout(() => {
          router.push(r.redirectTo ?? "/admin");
        }, 800);
      } else {
        setStatus({ kind: "error", message: r.message });
      }
    });
  }

  return (
    <div style={{ marginBottom: 24 }}>
      <button
        type="button"
        onClick={onAccept}
        disabled={status.kind === "busy" || status.kind === "ok"}
        className="play-auth__submit"
        style={{
          display: "inline-block",
          marginTop: 0,
          width: "auto",
          minWidth: 240,
        }}
      >
        {status.kind === "busy"
          ? "Accepting…"
          : status.kind === "ok"
            ? "✓ Welcome — taking you to /admin"
            : "Accept invite →"}
      </button>
      {status.kind === "error" && (
        <p
          role="alert"
          style={{
            margin: "16px 0 0",
            padding: "10px 14px",
            background: "rgba(176, 0, 32, 0.08)",
            border: "1px solid rgba(176, 0, 32, 0.3)",
            borderRadius: 8,
            color: "#b00020",
            fontSize: 13,
            fontWeight: 600,
            textAlign: "left",
          }}
        >
          {status.message}
        </p>
      )}
    </div>
  );
}
