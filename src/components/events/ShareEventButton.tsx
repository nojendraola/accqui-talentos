"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";

export function ShareEventButton({ eventId, title }: { eventId: string; title: string }) {
  const [copied, setCopied] = useState(false);

  async function shareEvent() {
    const url = new URL(`/events/${encodeURIComponent(eventId)}`, window.location.origin).toString();
    try {
      if (navigator.share) {
        await navigator.share({ title, text: `Book ${title} on Accqui`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setCopied(false);
    }
  }

  return <button className="market-button market-button--line market-share-button" type="button" onClick={shareEvent}>
    {copied ? <Check size={15} aria-hidden /> : <Share2 size={15} aria-hidden />}
    {copied ? "Link copied" : "Share"}
  </button>;
}
