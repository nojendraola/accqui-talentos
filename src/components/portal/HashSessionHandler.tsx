"use client";

// Recovers a Supabase session from a URL hash + honours a `?next=` param.
//
// Supabase sometimes returns auth tokens in the URL fragment (#access_token=…)
// instead of as a ?code= query param. This happens with the "implicit flow"
// — typically when the requested `redirect_to` isn't on Supabase's allowlist
// and it falls back to Site URL.
//
// Server components can't read URL fragments (client-only), so the
// /auth/callback route handler misses these. This component:
//   1. parses #access_token + #refresh_token from window.location.hash
//   2. calls supabase.auth.setSession to persist into cookies
//   3. clears the noisy hash + ?error=auth from the URL
//   4. if the URL has ?next=… (e.g. /admin/applications), pushes there
//   5. else router.refresh()es so the server re-renders signed in
//
// Mounted GLOBALLY in the root layout so every page self-heals. No-op when
// there's no token in the hash.

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { establishSessionFromLinkAction } from "@/app/auth/actions";
import { safeNext } from "@/lib/auth/safe-next";

export function HashSessionHandler() {
  const router = useRouter();

  useEffect(() => {
    if (typeof window === "undefined") return;

    const hash = window.location.hash;
    if (!hash || !hash.includes("access_token")) return;

    // Parse #access_token=...&refresh_token=...&token_type=...&...
    const params = new URLSearchParams(hash.slice(1));
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    if (!access_token || !refresh_token) return;

    // The session is set on the SERVER: on accqui.com (Firebase Hosting) it
    // lives in the server-side store, which browser cookies cannot reach.
    establishSessionFromLinkAction(access_token, refresh_token)
      .then((result) => {
        if (!result.ok) {
          console.error("[HashSessionHandler] session not established");
          return;
        }

        // Clean the URL: remove hash + ?error=auth query.
        const url = new URL(window.location.href);
        url.hash = "";
        url.searchParams.delete("error");

        // Honour ?next=<path> when present — lets a magic-link land
        // directly on /admin/applications (etc.) instead of just /portal.
        //
        // The branch is on PRESENCE of the param, not on its safety: with no
        // ?next= at all we must refresh in place, so routing an absent param
        // through safeNext's "/portal" default would redirect every hash
        // recovery to the portal. A hostile ?next= now goes to /portal with
        // the param stripped, where the old prefix check left it in the URL
        // and refreshed — same destination as the other four call sites.
        const rawNext = url.searchParams.get("next");
        if (rawNext) {
          url.searchParams.delete("next");
          window.history.replaceState({}, "", url.pathname + url.search);
          router.push(safeNext(rawNext, window.location.origin));
        } else {
          window.history.replaceState({}, "", url.pathname + url.search);
          router.refresh();
        }
      })
      .catch(() => {
        console.error("[HashSessionHandler] session request failed");
      });
  }, [router]);

  return null;
}
