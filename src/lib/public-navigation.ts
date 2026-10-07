import { productCanonicalOrigin, productSurface, type ProductSurface } from "./product-surface";

type NavigationEnv = Record<string, string | undefined>;

/** Public links only: never carry sessions, credentials or grants across products. */
export function publicProductHref(destination: ProductSurface, path: string, env: NavigationEnv = process.env): string {
  const surface = productSurface(env);
  if (surface === destination) return path;
  // The dedicated Careers domain is not accepted yet. Its working main-site
  // route remains the fallback until an explicit Careers origin is configured.
  const target = destination === "careers" && !env.NEXT_PUBLIC_CAREERS_SITE_URL
    ? "main" : destination;
  if (surface === target) return path;
  return `${productCanonicalOrigin({ ...env, ACCQUI_PRODUCT_SURFACE: target, NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: target })}${path}`;
}

/** Next only inlines direct NEXT_PUBLIC reads in client modules. */
export function browserPublicProductHref(destination: ProductSurface, path: string): string {
  return publicProductHref(destination, path, {
    NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_REWARDS_SITE_URL: process.env.NEXT_PUBLIC_REWARDS_SITE_URL,
    NEXT_PUBLIC_CAREERS_SITE_URL: process.env.NEXT_PUBLIC_CAREERS_SITE_URL,
  });
}
