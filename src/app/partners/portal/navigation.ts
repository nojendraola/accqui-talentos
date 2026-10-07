import { z } from "zod";

export function partnerPortalHref(path: string, partner?: unknown, days?: unknown): string {
  const query = new URLSearchParams();
  if (z.uuid().safeParse(partner).success) query.set("partner", partner as string);
  if (days === "7" || days === "30" || days === "90") query.set("days", days);
  return query.size ? `${path}?${query}` : path;
}

export function partnerSignInHref(path: string, partner?: unknown, days?: unknown): string {
  return `/auth/signin?reauth=1&next=${encodeURIComponent(partnerPortalHref(path, partner, days))}`;
}
