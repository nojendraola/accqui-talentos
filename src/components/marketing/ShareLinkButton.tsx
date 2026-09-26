"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";

export function ShareLinkButton({ path, title, text, label = "Share" }: { path: string; title: string; text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function share() {
    const url = new URL(path, window.location.origin).toString();
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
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

  return <button className="market-button market-button--line market-share-button" type="button" onClick={share}>
    {copied ? <Check size={15} aria-hidden /> : <Share2 size={15} aria-hidden />}
    {copied ? "Link copied" : label}
  </button>;
}
