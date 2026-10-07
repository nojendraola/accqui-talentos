import { safeNext } from "./safe-next";

export const NAVIGATION_RETURN_PATH_HEADER = "x-accqui-navigation-return-path";
export const MAX_NAVIGATION_RETURN_PATH_LENGTH = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const referenceFields = new Set(["partner", "business", "order", "memberId", "partnerId", "offerId", "evidenceId", "privacyEvidenceId", "privacyCaseId", "challengeCaseId", "caseId", "search"]);

export function navigationPathInFamily(path: string, family: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0];
  return pathname === family || pathname.startsWith(`${family}/`);
}

function allowedQuery(pathname: string, key: string, value: string): boolean {
  if (value.length > 512 || /[\x00-\x1f\x7f\\]/.test(value)) return false;
  if (navigationPathInFamily(pathname, "/partners/portal")) {
    return (key === "partner" && UUID.test(value))
      || (pathname === "/partners/portal/reports/performance" && key === "days" && /^(7|30|90)$/.test(value));
  }
  if (referenceFields.has(key)) return UUID.test(value);
  if (key === "cursor") return pathname === "/admin/rewards/club"
    ? /^[A-Za-z0-9_-]{1,512}$/.test(value) : UUID.test(value);
  if (key === "ref") return pathname === "/app/referrals" && /^ref_[A-Za-z0-9_-]{43}$/.test(value);
  if (key === "mode") return pathname === "/app/preferences" && value === "onboarding";
  if (key === "days") return /^(7|30|90)$/.test(value);
  if (key === "periodEnd") return pathname === "/admin/rewards/club"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
  if (["page", "limit", "quantity", "points"].includes(key)) return /^(0|[1-9]\d{0,5})$/.test(value);
  if (["status", "severity", "sort", "active"].includes(key)) return /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(value);
  if (navigationPathInFamily(pathname, "/admin") && !navigationPathInFamily(pathname, "/admin/rewards")) {
    if (key === "origin") return /^\/admin\/applications\/[0-9a-f-]+$/i.test(pathname) && value === "in-progress";
    if (key === "country") return navigationPathInFamily(pathname, "/admin/applications") && value.length <= 100;
    if (["archivePage", "spamPage"].includes(key)) return pathname === "/admin/stories" && /^(?:[1-9]\d{0,5}|1000000)$/.test(value);
    return ["q", "frustration", "area", "who", "rating", "student", "giveaway", "deposit", "again", "rent"].includes(key) && value.length <= 200;
  }
  return false;
}

/** Pure navigation projection shared by proxy and layouts; never authority.
 * Proxy MUST remove the incoming header and stamp this only on GET/HEAD.
 * Layouts revalidate it and independently check identity, grants and family.
 */
export function navigationReturnPath(raw: string | null | undefined, origin: string): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > MAX_NAVIGATION_RETURN_PATH_LENGTH
    || /[\x00-\x20\x7f\\]/.test(raw)) return null;
  const rawPath = raw.split(/[?#]/, 1)[0];
  // Reject traversal/encoded separators before URL normalization erases them.
  if (!/^\/[A-Za-z0-9/_~.\-]*$/.test(rawPath) || rawPath.includes("//")
    || rawPath.split("/").some((part) => part === "." || part === "..")) return null;
  const safe = safeNext(raw, origin, "");
  if (!safe || !["/app", "/partners/portal", "/admin"].some((family) => navigationPathInFamily(safe, family))) return null;
  const url = new URL(safe, origin);
  const retained: string[] = [];
  // Keep original encoding/order for valid fields, omit ambiguous duplicates.
  for (const field of url.search.slice(1).split("&")) {
    if (!field) continue;
    const entry = new URLSearchParams(field);
    const [key, value] = [...entry.entries()][0] ?? [];
    if (!key || url.searchParams.getAll(key).length !== 1) continue;
    if (key === "next" && url.pathname === "/app/preferences") {
      const nested = navigationReturnPath(value, origin);
      if (nested && navigationPathInFamily(nested, "/app")
        && !navigationPathInFamily(nested, "/app/preferences")) {
        retained.push(`next=${encodeURIComponent(nested)}`);
      }
    } else if (allowedQuery(url.pathname, key, value)) retained.push(field);
  }
  const result = url.pathname + (retained.length ? `?${retained.join("&")}` : "");
  return result.length <= MAX_NAVIGATION_RETURN_PATH_LENGTH ? result : null;
}
