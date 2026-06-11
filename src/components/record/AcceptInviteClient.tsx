"use client";

// Client wrapper for the "Unlock my record" button on /record/accept/<token>.
// Keeps the parent page a Server Component (auth-aware) while the button
// drives the accept Server Action with loud, retryable status feedback.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptBetaInviteAction } from "@/app/record/accept/[token]/actions";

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

  function onUnlock() {
    if (status.kind === "busy" || status.kind === "ok") return;
    setStatus({ kind: "busy" });
    startTransition(async () => {
      try {
        const r = await acceptBetaInviteAction(token);
        if (r.ok) {
          setStatus({ kind: "ok", message: r.message });
          // refresh so server components re-render with access granted,
          // then move on to the record itself.
          router.refresh();
          setTimeout(() => {
            router.push(r.redirectTo ?? "/record");
          }, 800);
        } else {
          setStatus({ kind: "error", message: r.message });
        }
      } catch {
        // The action call itself rejected (offline, deploy skew) — without
        // this catch the button would stay disabled forever.
        setStatus({
          kind: "error",
          message:
            "Couldn't reach the server. Check your connection and try again.",
        });
      }
    });
  }

  return (
    <div style={{ marginBottom: 24 }}>
      <button
        type="button"
        onClick={onUnlock}
        disabled={status.kind === "busy" || status.kind === "ok"}
        className="play-btn play-btn-primary play-auth__submit"
        style={{ marginTop: 0 }}
      >
        {status.kind === "busy"
          ? "Unlocking…"
          : status.kind === "ok"
            ? "Unlocked — taking you to your record"
            : "Unlock my record"}
      </button>
      {status.kind === "error" && (
        <p role="alert" className="play-auth__error">
          {status.message}
        </p>
      )}
    </div>
  );
}
