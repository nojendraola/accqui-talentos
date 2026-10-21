export type ProductSurface = "main" | "careers" | "rewards";

type ProductEnv = {
  ACCQUI_PRODUCT_SURFACE?: string;
  NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE?: string;
  NEXT_PUBLIC_SITE_URL?: string;
  NEXT_PUBLIC_CAREERS_SITE_URL?: string;
  NEXT_PUBLIC_REWARDS_SITE_URL?: string;
  [key: string]: string | undefined;
};

const COMMON_PAGE_PREFIXES = [
  "/auth",
  "/privacy",
  "/terms",
  "/support",
  "/account-deletion",
  "/unsubscribe",
  "/manifest.webmanifest",
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image",
  "/_not-found",
] as const;

const COMMON_API_PREFIXES = ["/api/auth", "/api/health", "/api/unsubscribe"] as const;

const CAREERS_PAGE_PREFIXES = [
  "/careers",
  "/join",
  "/portal",
  "/admin",
  "/book",
  "/feedback",
  "/accept-invite",
] as const;

const REWARDS_PAGE_PREFIXES = [
  "/legal",
  "/cookies",
  "/refunds",
  "/accessibility",
  "/app",
  "/partners",
  "/admin/rewards",
  "/rent-rewards",
  "/rewards",
  "/discover",
  "/offers-desk",
] as const;

const CAREERS_API_PREFIXES = [
  "/api/candidate",
  "/api/admin",
  "/api/webhooks/cal",
  "/api/webhooks/resend",
] as const;

const REWARDS_API_PREFIXES = ["/api/rewards"] as const;
const REWARDS_INTERNAL_PATH = "/api/internal/rewards-return-reminders";

function exactOrChild(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function productSurfaceFromEnv(env: ProductEnv): ProductSurface {
  const server = env.ACCQUI_PRODUCT_SURFACE?.trim().toLowerCase();
  const browser = env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE?.trim().toLowerCase();
  const selected = server || browser;
  return selected === "careers" || selected === "rewards" ? selected : "main";
}

export function productSurface(env: ProductEnv = process.env): ProductSurface {
  return productSurfaceFromEnv(env);
}

export function assertProductSurfaceConfiguration(env: ProductEnv): ProductSurface {
  const server = env.ACCQUI_PRODUCT_SURFACE?.trim().toLowerCase();
  const browser = env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE?.trim().toLowerCase();
  if (server && browser && server !== browser) {
    throw new Error("Accqui product surface configuration does not match.");
  }
  return productSurfaceFromEnv(env);
}

export function productLabel(surface: ProductSurface): string {
  return surface === "careers"
    ? "Accqui Careers"
    : surface === "rewards"
      ? "Accqui Rent Rewards"
      : "Accqui";
}

export function productHome(surface: ProductSurface): string {
  return surface === "careers" ? "/careers" : surface === "rewards" ? "/rent-rewards" : "/";
}

/**
 * Browser-safe surface lookup. Next inlines only direct
 * `process.env.NEXT_PUBLIC_*` reads, so client components must use this rather
 * than passing `process.env` as an object.
 */
export function browserProductSurface(): ProductSurface {
  return productSurfaceFromEnv({ NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE });
}

export function productSignedInHome(surface: ProductSurface): string {
  return surface === "rewards" ? "/app" : "/portal";
}

export function productIdentityPlatformTenantId(env: ProductEnv): string {
  const surface = productSurfaceFromEnv(env);
  return (surface === "careers"
    ? env.ACCQUI_CAREERS_IDENTITY_PLATFORM_TENANT_ID
    : surface === "rewards"
      ? env.ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID
      : env.ACCQUI_IDENTITY_PLATFORM_TENANT_ID
  )?.trim() ?? "";
}

export function productIdentityPlatformProjectId(env: ProductEnv): string {
  const surface = productSurfaceFromEnv(env);
  const productProject = surface === "careers"
    ? env.ACCQUI_CAREERS_IDENTITY_PLATFORM_PROJECT_ID
    : surface === "rewards"
      ? env.ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID
      : undefined;
  return productProject?.trim()
    || env.ACCQUI_IDENTITY_PLATFORM_PROJECT_ID?.trim()
    || env.GOOGLE_CLOUD_PROJECT?.trim()
    || "";
}

export function productCanonicalOrigin(env: ProductEnv): string {
  const surface = productSurfaceFromEnv(env);
  const configured = surface === "careers"
    ? env.NEXT_PUBLIC_CAREERS_SITE_URL
    : surface === "rewards"
      ? env.NEXT_PUBLIC_REWARDS_SITE_URL
      : env.NEXT_PUBLIC_SITE_URL;
  const fallback = surface === "careers"
    ? "https://careers.accqui.com"
    : surface === "rewards"
      ? "https://rewards.accqui.com"
      : "https://accqui.com";
  try {
    return new URL(configured ?? fallback).origin;
  } catch {
    return fallback;
  }
}

export function productCookieName(surface: ProductSurface, kind: "supabase" | "identity-session" | "identity-csrf", production: boolean): string {
  if (surface === "main" && kind !== "supabase") {
    const legacy = kind === "identity-session" ? "accqui_identity_session" : "accqui_identity_csrf";
    return production ? `__Host-${legacy}` : legacy;
  }
  const suffix = kind === "supabase"
    ? "supabase"
    : kind === "identity-session"
      ? "identity_session"
      : "identity_csrf";
  const name = `accqui_${surface}_${suffix}`;
  return production ? `__Host-${name}` : name;
}

export type ProductRouteDecision =
  | { action: "allow" }
  | { action: "redirect"; location: string }
  | { action: "not-found" };

/**
 * Product deployments expose only their own pages and APIs. This is an
 * application boundary in addition to separate auth tenants and databases;
 * it prevents a valid session on one subdomain from discovering another
 * product's runtime surface.
 */
export type MainRewardsRoutes = "serve" | "redirect";

/**
 * Whether the main accqui.com deployment still serves Rent Rewards routes.
 * Only the exact string "redirect" moves them to the Rewards origin, so an
 * unset or mistyped value keeps today's behaviour until rewards.accqui.com is
 * live (production runbook gate P8).
 */
export function mainRewardsRoutes(env: ProductEnv = process.env): MainRewardsRoutes {
  return env.ACCQUI_MAIN_REWARDS_ROUTES?.trim() === "redirect" ? "redirect" : "serve";
}

export function productRouteDecision(
  surface: ProductSurface,
  pathname: string,
  options: { mainRewards?: MainRewardsRoutes; rewardsOrigin?: string; search?: string } = {},
): ProductRouteDecision {
  // Scheduled promotional admission belongs only to the dedicated Rewards
  // runtime. Never forward its service-account capability to another origin.
  if (exactOrChild(pathname, REWARDS_INTERNAL_PATH)) {
    return surface === "rewards" && pathname === REWARDS_INTERNAL_PATH
      ? { action: "allow" } : { action: "not-found" };
  }
  // A wallet link is a member-bound one-time capability. Never redirect its
  // token across product origins or let Careers refresh it as a legacy session.
  if (exactOrChild(pathname, "/v1/wallet-card/exchange")) {
    return surface === "rewards" ? { action: "allow" } : { action: "not-found" };
  }
  if (surface === "main") {
    if (exactOrChild(pathname, "/rewards")) return { action: "allow" };
    if (options.mainRewards !== "redirect") return { action: "allow" };
    // Rewards authority lives on its own origin with its own session cookie.
    // Once that origin is live, the main site must not run Rewards pages or
    // APIs under the main Supabase project.
    if (exactOrChild(pathname, "/api/rewards")) return { action: "not-found" };
    if (REWARDS_PAGE_PREFIXES.some((prefix) => exactOrChild(pathname, prefix))) {
      const origin = options.rewardsOrigin ?? "https://rewards.accqui.com";
      const search = options.search?.startsWith("?") ? options.search : "";
      return { action: "redirect", location: `${origin}${pathname}${search}` };
    }
    return { action: "allow" };
  }
  if (pathname === "/") return { action: "redirect", location: productHome(surface) };

  if (COMMON_PAGE_PREFIXES.some((prefix) => exactOrChild(pathname, prefix))) {
    return { action: "allow" };
  }

  if (pathname.startsWith("/api/")) {
    if (exactOrChild(pathname, "/api/ai-review")) {
      return surface === "careers" && pathname === "/api/ai-review"
        ? { action: "allow" } : { action: "not-found" };
    }
    if (COMMON_API_PREFIXES.some((prefix) => exactOrChild(pathname, prefix))) {
      return { action: "allow" };
    }
    const prefixes = surface === "careers" ? CAREERS_API_PREFIXES : REWARDS_API_PREFIXES;
    return prefixes.some((prefix) => exactOrChild(pathname, prefix))
      ? { action: "allow" }
      : { action: "not-found" };
  }

  if (surface === "careers") {
    // Rewards administration is nested below /admin in the current route
    // tree, so deny it before accepting the Careers admin prefix.
    if (exactOrChild(pathname, "/admin/rewards")) return { action: "not-found" };
    return CAREERS_PAGE_PREFIXES.some((prefix) => exactOrChild(pathname, prefix))
      ? { action: "allow" }
      : { action: "redirect", location: "/careers" };
  }

  return REWARDS_PAGE_PREFIXES.some((prefix) => exactOrChild(pathname, prefix))
    ? { action: "allow" }
    : { action: "redirect", location: "/app" };
}
