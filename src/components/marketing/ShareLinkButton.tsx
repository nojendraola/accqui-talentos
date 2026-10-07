"use client";

import { Check, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function ShareLinkButton({ path, title, text, label = "Share" }: { path: string; title: string; text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  async function share() {
    const url = new URL(path, window.location.origin).toString();
    setManualUrl("");
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setCopied(false);
      setManualUrl(url);
    }
  }

  return <><button className="market-button market-button--line market-share-button" type="button" onClick={share}>
    {copied ? <Check size={15} aria-hidden /> : <Share2 size={15} aria-hidden />}
    {copied ? "Link copied" : label}
  </button>{manualUrl ? <label className="market-share-fallback" role="status">Sharing is unavailable here. Copy this link manually:<input aria-label="Link to share" value={manualUrl} readOnly onFocus={event => event.currentTarget.select()} /></label> : null}</>;
}
