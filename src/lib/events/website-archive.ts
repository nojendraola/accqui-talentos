/** Founder-directed website archive. Runtime flags cannot reopen this feature.
 * The separate booking service, records and retained implementation are unchanged. */
export const EVENTS_WEBSITE_ARCHIVED = true;

const ARCHIVED_PREFIXES = [
  "/events", "/app/events", "/staff/events", "/staff/event-administration",
  "/scanner", "/api/events-artwork", "/api/events-scanner",
  "/api/internal/events-ticket-delivery", "/admin/rewards/events",
  "/admin/email-templates/events-tickets",
] as const;

/** Match route families, including encoded/static-asset URLs, before identity work. */
export function isArchivedEventsWebsitePath(pathname: string): boolean {
  if (!EVENTS_WEBSITE_ARCHIVED) return false;
  let path = pathname;
  try { path = decodeURIComponent(path); } catch { /* invalid escapes cannot name a route */ }
  path = new URL(path.replace(/\\/g, "/").replace(/\/+/g, "/"), "https://archive.invalid").pathname;
  return path === "/scanner.webmanifest" || path === "/accqui-nightlife.jpg"
    || ARCHIVED_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

/** Optimized images can outlive their source in Next's image cache. Block the
 * source URL before the optimizer, including absolute links to the public site. */
export function isArchivedEventsImageUrl(imageUrl: string, requestOrigin: string): boolean {
  try {
    const image = new URL(imageUrl, requestOrigin);
    if (![requestOrigin, "https://accqui.com", "https://www.accqui.com"].includes(image.origin)) return false;
    return isArchivedEventsWebsitePath(image.pathname);
  } catch { return false; }
}
