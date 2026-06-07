"use client";

// Recovers a Supabase session from a URL hash and writes it into cookies.
//
// Supabase sometimes returns auth tokens in the URL fragment (#access_token=…)
// instead of as a ?code= query param. This happens with the "implicit flow"
// — typically when the requested `redirect_to` isn't on Supabase's allowlist
// and it falls back to the Site URL.
//
// Server components can't read URL fragments (only the client can), so the
// /auth/callback route handler misses these and our /portal page sees the
// user as anonymous despite having a perfectly valid token in the hash.
//
// This component runs on the client, detects that pattern, calls
// supabase.auth.setSession to persist the session into cookies, clears the
// hash from the URL (so it doesn't end up bookmarked), and refreshes the
// page so the server re-renders with the active session.
//
// Drop it anywhere a stranded hash might land. Currently mounted on /portal,
// but safe to add elsewhere — it's a no-op when there's no token in the hash.

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

export function HashSessionHandler() {
  const router = useRouter();

  useEffect(() => {
    // SSR-guard (paranoid — "use client" handles this, but harmless)
    if (typeof window === "undefined") return;

    const hash = window.location.hash;
    if (!hash || !hash.includes("access_token")) return;

    // Parse #access_token=...&refresh_token=...&token_type=...&...
    const params = new URLSearchParams(hash.slice(1));
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    if (!access_token || !refresh_token) return;

    const supabase = supabaseBrowser();

    // setSession writes the session to localStorage + cookies (via @supabase/ssr).
    supabase.auth
      .setSession({ access_token, refresh_token })
      .then(({ error }) => {
        if (error) {
          console.error("[HashSessionHandler] setSession failed:", error.message);
          return;
        }
        // Clear the hash + any noisy error query param so the URL is clean.
        // Then refresh so the SERVER component re-renders signed in.
        const url = new URL(window.location.href);
        url.hash = "";
        url.searchParams.delete("error");
        window.history.replaceState({}, "", url.pathname + url.search);
        router.refresh();
      })
      .catch((err) => {
        console.error("[HashSessionHandler] setSession threw:", err);
      });
  }, [router]);

  return null;
}
