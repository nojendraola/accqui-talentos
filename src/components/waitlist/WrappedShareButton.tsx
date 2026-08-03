"use client";

// "Share my Wrapped" — renders the anonymous tenancy-wrapped card to a PNG and
// shares it via the Web Share API (mobile), falling back to a download. All
// client-side; the image never contains name/email/address (see wrapped-card).

import { useState } from "react";
import { drawWrappedCard, type WrappedData } from "@/lib/wrapped-card";

export function WrappedShareButton(props: WrappedData) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | "shared" | "saved">(null);

  async function toPng(): Promise<Blob | null> {
    const canvas = document.createElement("canvas");
    // If the context couldn't be obtained, don't share a blank image.
    if (!drawWrappedCard(canvas, props)) return null;
    return new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
  }

  async function handleShare() {
    if (busy) return;
    setBusy(true);
    setDone(null);
    try {
      const blob = await toPng();
      if (!blob) {
        setBusy(false);
        return;
      }
      const file = new File([blob], "my-tenancy-wrapped.png", {
        type: "image/png",
      });

      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (nav.canShare && nav.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: "My tenancy, wrapped",
            text: "I reviewed my rent on Accqui.",
          });
          setDone("shared");
          return;
        } catch (err) {
          // Dismissing the share sheet is a deliberate choice, NOT consent to
          // save a file — bail silently instead of force-downloading. Only a
          // genuine share failure falls through to the download fallback.
          if (err instanceof Error && err.name === "AbortError") return;
        }
      }

      // Fallback: download the image.
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "my-tenancy-wrapped.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Defer the revoke — some browsers read the blob asynchronously and a
      // same-tick revoke can abort the download.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDone("saved");
    } catch {
      // Best effort — a failed share/save never blocks the success screen.
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wrap-share">
      <button
        type="button"
        className="wrap-share__btn"
        onClick={handleShare}
        disabled={busy}
      >
        {busy ? "Making your card…" : "📸 Share my Wrapped"}
      </button>
      {done ? (
        <p className="wrap-share__note">
          {done === "shared" ? "Shared. Thanks for spreading the word." : "Saved to your device."}
        </p>
      ) : null}
    </div>
  );
}
