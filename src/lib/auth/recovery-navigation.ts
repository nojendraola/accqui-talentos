import { DEFAULT_NEXT } from "./default-destination";
import { navigationPathInFamily, navigationReturnPath, MAX_NAVIGATION_RETURN_PATH_LENGTH } from "./navigation-return";
import { safeNext } from "./safe-next";

/** Carry navigation, never an email action capability, across recovery links. */
export function recoveryReturnPath(raw: string | null | undefined, origin: string, fallback = DEFAULT_NEXT): string {
  if (typeof raw !== "string" || raw.length > MAX_NAVIGATION_RETURN_PATH_LENGTH) return fallback;
  const path = safeNext(raw, origin, fallback);
  if (navigationPathInFamily(path, "/auth")) return fallback;
  if (["/app", "/partners/portal", "/admin"].some((family) => navigationPathInFamily(path, family))) {
    return navigationReturnPath(path, origin) ?? fallback;
  }
  const url = new URL(path, origin);
  for (const key of [...url.searchParams.keys()]) {
    if (/code|token|secret|password|email|key|continueurl|returnorigin/i.test(key)) url.searchParams.delete(key);
  }
  return url.pathname + url.search;
}

export function recoveryHref(page: "/auth/forgot" | "/auth/reset" | "/auth/signin", next: string, origin: string, options: { reauth?: boolean; resetSuccess?: boolean } = {}): string {
  const query = new URLSearchParams();
  if (options.reauth) query.set("reauth", "1");
  if (options.resetSuccess) query.set("reset", "success");
  query.set("next", recoveryReturnPath(next, origin));
  return `${page}?${query}`;
}

/** Identity Platform returns our continueUrl alongside its OOB action code.
 * Read only its validated navigation field; never follow the action URL itself.
 */
export function recoveryActionNext(next: string | undefined, continueUrl: string | undefined, origin: string): string {
  if (next !== undefined) return recoveryReturnPath(next, origin);
  const path = safeNext(continueUrl, origin, "");
  if (!path || path.length > MAX_NAVIGATION_RETURN_PATH_LENGTH) return DEFAULT_NEXT;
  const url = new URL(path, origin);
  return url.pathname === "/auth/reset" && url.searchParams.getAll("next").length === 1
    ? recoveryReturnPath(url.searchParams.get("next"), origin) : DEFAULT_NEXT;
}
