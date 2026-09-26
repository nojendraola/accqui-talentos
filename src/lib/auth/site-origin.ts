// The canonical origin of this deployment, for server-side code.
//
// Extracted so the auth pages can hand an origin to safeNext(). They had no
// origin in scope, and the obvious source — getOrigin() in
// src/app/auth/actions.ts — cannot be shared: that module is "use server", so
// every export must be an async function and exporting a plain helper from it
// breaks the build.
//
// Deliberately NOT re-exported from safe-next.ts: that module is bundled for
// the browser (HashSessionHandler is a client component) and takes its origin
// as a parameter precisely so it never reads the environment.
//
// Production must stay pinned to the canonical site. Netlify previews and
// branch deploys, however, are isolated acceptance environments: sending an
// OAuth callback to the production host crosses that boundary and can make a
// staging test operate on production. Netlify supplies DEPLOY_PRIME_URL as the
// stable URL for the current preview/branch deploy, so use it only in those
// non-production contexts and only when it belongs to this Netlify site.

type SiteOriginEnv = Partial<
  Record<
    | "CONTEXT"
    | "DEPLOY_PRIME_URL"
    | "NEXT_PUBLIC_SITE_URL"
    | "NEXT_PUBLIC_CAREERS_SITE_URL"
    | "NEXT_PUBLIC_REWARDS_SITE_URL"
    | "ACCQUI_PRODUCT_SURFACE"
    | "NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE"
    | "SITE_NAME",
    string
  >
>;

import { productCanonicalOrigin } from "@/lib/product-surface";

export function siteOriginFromEnv(env: SiteOriginEnv): string {
  if (env.CONTEXT === "deploy-preview" || env.CONTEXT === "branch-deploy") {
    try {
      const candidate = new URL(env.DEPLOY_PRIME_URL ?? "");
      const siteName = env.SITE_NAME?.trim().toLowerCase();
      const expectedSuffix = siteName ? `--${siteName}.netlify.app` : null;
      if (
        candidate.protocol === "https:" &&
        expectedSuffix &&
        candidate.hostname.toLowerCase().endsWith(expectedSuffix)
      ) {
        return candidate.origin;
      }
    } catch {
      // Fail closed to the configured canonical origin below.
    }
  }

  try {
    return productCanonicalOrigin(env);
  } catch {
    return productCanonicalOrigin({});
  }
}

/**
 * The production app's own Cloud Run address. accqui.com reaches the app
 * through Firebase Hosting, which forwards only a cookie named __session, so
 * the Supabase sign-in cookies never arrive there. Signing in at this address
 * works; an auth flow started here must also return here, because Google's
 * one-time PKCE verifier cookie is set on this host. Remove once accqui.com is
 * served straight from Cloud Run.
 */
export const PRODUCTION_DIRECT_ORIGIN = "https://accqui-web-production-piczaj4d5q-nw.a.run.app";

/**
 * Select the origin for a browser auth flow without trusting forwarded-host
 * headers. The candidate comes from window.location.origin or request.url and
 * is accepted only when it is canonical, belongs to this Netlify site, or is
 * the production app's own Cloud Run address (for the canonical accqui.com
 * deployment only).
 */
export function authFlowOriginFromEnv(
  rawCandidate: string | null | undefined,
  env: SiteOriginEnv,
): string {
  const canonical = siteOriginFromEnv(env);
  if (typeof rawCandidate !== "string" || rawCandidate === "") return canonical;

  try {
    const candidate = new URL(rawCandidate);
    if (candidate.origin === canonical) return candidate.origin;
    if (canonical === "https://accqui.com" && candidate.origin === PRODUCTION_DIRECT_ORIGIN) return candidate.origin;

    const siteName = env.SITE_NAME?.trim().toLowerCase() || "accqui";
    if (
      candidate.protocol === "https:" &&
      candidate.hostname.toLowerCase().endsWith(`--${siteName}.netlify.app`)
    ) {
      return candidate.origin;
    }
  } catch {
    // Fail closed to the canonical origin.
  }

  return canonical;
}

export function authFlowOrigin(rawCandidate: string | null | undefined): string {
  return authFlowOriginFromEnv(rawCandidate, {
    CONTEXT: process.env.CONTEXT,
    DEPLOY_PRIME_URL: process.env.DEPLOY_PRIME_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_CAREERS_SITE_URL: process.env.NEXT_PUBLIC_CAREERS_SITE_URL,
    NEXT_PUBLIC_REWARDS_SITE_URL: process.env.NEXT_PUBLIC_REWARDS_SITE_URL,
    ACCQUI_PRODUCT_SURFACE: process.env.ACCQUI_PRODUCT_SURFACE,
    NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE,
    SITE_NAME: process.env.SITE_NAME,
  });
}

export function siteOrigin(): string {
  return siteOriginFromEnv({
    CONTEXT: process.env.CONTEXT,
    DEPLOY_PRIME_URL: process.env.DEPLOY_PRIME_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_CAREERS_SITE_URL: process.env.NEXT_PUBLIC_CAREERS_SITE_URL,
    NEXT_PUBLIC_REWARDS_SITE_URL: process.env.NEXT_PUBLIC_REWARDS_SITE_URL,
    ACCQUI_PRODUCT_SURFACE: process.env.ACCQUI_PRODUCT_SURFACE,
    NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE,
    SITE_NAME: process.env.SITE_NAME,
  });
}
