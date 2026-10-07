import "server-only";
import { headers } from "next/headers";
import { NAVIGATION_RETURN_PATH_HEADER, navigationPathInFamily, navigationReturnPath } from "./navigation-return";
import { siteOrigin } from "./site-origin";

/** The reserved hint comes from proxy, but every layout validates it again. */
export async function layoutSignInHref(family: "/app" | "/partners/portal" | "/admin", options: { reauth?: boolean; fallback?: string } = {}): Promise<string> {
  let next = options.fallback ?? family;
  try {
    const raw = (await headers()).get(NAVIGATION_RETURN_PATH_HEADER);
    const path = navigationReturnPath(raw, siteOrigin());
    if (path && navigationPathInFamily(path, family)) next = path;
  } catch {
    // A missing request context is not a reason to guess a destination.
  }
  const encoded = next === family || (family === "/admin" && next === "/admin/rewards") ? next : encodeURIComponent(next);
  return `/auth/signin?${options.reauth ? "reauth=1&" : ""}next=${encoded}`;
}
