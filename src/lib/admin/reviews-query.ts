import type { AdminSearchParams } from "./applications-query";

// A fixed route and allowlisted keys, never a browser-supplied return URL.
export function reviewContextSearch(sp: AdminSearchParams): string {
  const params = new URLSearchParams();
  for (const key of ["q", "frustration", "area", "who", "rating", "student", "giveaway", "deposit", "again", "rent", "sort"]) {
    const value = sp[key];
    if (typeof value === "string" && value.trim()) params.set(key, value.trim());
  }
  return params.toString();
}

export function reviewsHref(sp: AdminSearchParams): string {
  const qs = reviewContextSearch(sp);
  return `/admin/reviews${qs ? `?${qs}` : ""}`;
}
