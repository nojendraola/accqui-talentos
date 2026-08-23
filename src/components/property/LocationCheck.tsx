"use client";

// The location check — the trust boundary, from the renter's side.
//
// ── PERMISSION UX ─────────────────────────────────────────────────────────
// The browser prompt is NEVER triggered on page load. The user reads what the
// location is for, taps a button, and only then does the prompt appear. An
// unexplained permission dialog is how people learn to hit "block".
//
// ── WHAT IS SHOWN ─────────────────────────────────────────────────────────
// The outcome and what to do about it. Never distance, accuracy, effective
// radius, coordinates or algorithm internals — those are internal provenance,
// and showing them would both leak the rule and invite gaming it.

import { useState, useTransition } from "react";
import { PlayButton } from "@/components/ui/play/PlayButton";
import {
  browserGeolocationProvider,
  type GeolocationProvider,
} from "@/lib/browser/geolocation";
import {
  recordLocationPermissionDenied,
  verifyPropertyProximity,
} from "@/app/property/capture-actions";
import type { CaptureSessionView } from "@/lib/property/capture-contracts";

interface Props {
  inspectionId: string;
  onPassed: (session: CaptureSessionView) => void;
  /** Injectable for tests; production uses the browser provider. */
  provider?: GeolocationProvider;
}

export function LocationCheck({
  inspectionId,
  onPassed,
  provider = browserGeolocationProvider,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"info" | "error">("info");

  function check() {
    setMessage(null);
    startTransition(async () => {
      if (!provider.isSupported()) {
        // No silent fallback: without a location API there is no check, and
        // without a check there is no capture.
        setTone("error");
        setMessage(
          "This browser can't share your location, so we can't run the check here. Try Safari or Chrome on your phone.",
        );
        return;
      }

      const fix = await provider.getCurrentPosition();

      if (!fix.ok) {
        if (fix.kind === "PERMISSION_DENIED") {
          // Recorded server-side so friction is diagnosable — with no position,
          // because there isn't one.
          await recordLocationPermissionDenied(inspectionId);
          setTone("error");
          setMessage(
            "Accqui needs your device location to check you're at the property. You can allow it in your browser settings and try again.",
          );
          return;
        }
        setTone("error");
        setMessage(
          fix.kind === "TIMEOUT"
            ? "That took too long. Try moving near a window and check again."
            : "We couldn't get your location just then. Try again in a moment.",
        );
        return;
      }

      const outcome = await verifyPropertyProximity({
        inspectionId,
        deviceLatitude: fix.latitude,
        deviceLongitude: fix.longitude,
        reportedAccuracyMetres: fix.accuracyMetres,
        clientObservedAt: fix.observedAt,
      });

      if (outcome.kind === "PASSED") {
        setTone("info");
        setMessage(outcome.message);
        onPassed(outcome.session);
        return;
      }
      setTone("error");
      setMessage(outcome.message);
    });
  }

  return (
    <div className="insp__gate">
      <h3 className="insp__gate-title">Check you&rsquo;re at the property</h3>
      <p className="insp__gate-body">
        Accqui uses your device location during Move-In capture to check that
        you&rsquo;re close to this property. We don&rsquo;t track you between
        checks.
      </p>
      <PlayButton onClick={check} disabled={pending}>
        {pending ? "Checking…" : "Check location"}
      </PlayButton>
      {message && (
        <p
          className={tone === "error" ? "insp__error" : "insp__gate-ok"}
          role="status"
        >
          {message}
        </p>
      )}
    </div>
  );
}
