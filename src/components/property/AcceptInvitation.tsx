"use client";

// Accepting an invitation. Deliberately a button, not an automatic redemption
// on page load.
//
// Redeeming is a one-way act: it creates a real occupancy at somebody's home,
// with a start date and a place in a household. A link opened by a preview
// bot, a mail scanner, or a curious tap in a group chat must not spend it. So
// the person says yes, once, on purpose.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PlayButton } from "@/components/ui/play/PlayButton";
import { acceptPropertyInvitation } from "@/app/property/property-actions";
import { formatInviteExpiry } from "@/lib/property/invites";

export function AcceptInvitation({
  token,
  expiresAt,
}: {
  token: string;
  expiresAt: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await acceptPropertyInvitation(token);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      // Straight into the household, not back to a confirmation screen.
      router.push("/property");
    } catch (err) {
      console.error("[invite] accept failed:", err);
      setError(
        "Something went wrong accepting this invitation. It's not something you did — please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mi-card" aria-labelledby="mi-accept">
      <h2 id="mi-accept" className="mi-card__h2">You&apos;ve been invited</h2>
      <p className="mi-card__body">
        Accepting adds you to this household&apos;s Move-In Record. You&apos;ll
        be able to document shared rooms together — your own room stays private
        to you, and theirs stays private to them.
      </p>
      <p className="mi-card__body">
        This invitation works until {formatInviteExpiry(expiresAt)}.
      </p>

      {error && (
        <p role="alert" className="mi-invite__error">
          {error}
        </p>
      )}

      <PlayButton onClick={accept} disabled={busy} className="mi-card__cta">
        {busy ? "Joining…" : "Join this household"}
      </PlayButton>
    </section>
  );
}
