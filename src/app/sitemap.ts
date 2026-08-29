import type { MetadataRoute } from "next";

// Generates /sitemap.xml — lists public URLs for search engines.
// Admin / API / auth-gated pages excluded.
//
// Phase 6 audit fix: /portal removed from the sitemap — it requires auth
// and immediately 307s to /auth/signin?next=/portal, so listing it just
// wastes crawl budget. /community/[postId] threads are intentionally
// omitted because the content is members-only (RLS-gated); if public posts
// ship later, add a dynamic sitemap segment at src/app/community/sitemap.ts.
// Phase 6 audit fix: production domain fallback changed to accqui.com
// (was "join.accqui.com" which isn't the canonical production host).
export default function sitemap(): MetadataRoute.Sitemap {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://accqui.com";
  const now = new Date();
  const urls = [
    { url: "/",              priority: 1.0,  freq: "weekly"  as const },
    // /home is the fuller marketing page but / is the primary root — keep one
    // unambiguous priority-1.0 root so ranking authority isn't split.
    { url: "/home",          priority: 0.8,  freq: "weekly"  as const },
    { url: "/careers",       priority: 0.9,  freq: "weekly"  as const },
    { url: "/join/apply",  priority: 0.95, freq: "weekly"  as const },
    { url: "/story",       priority: 0.8,  freq: "monthly" as const },
    { url: "/heard",       priority: 0.6,  freq: "monthly" as const },
    { url: "/beta",        priority: 0.7,  freq: "monthly" as const },
    { url: "/community",   priority: 0.7,  freq: "weekly"  as const },
    { url: "/feedback",    priority: 0.6,  freq: "monthly" as const },
    { url: "/privacy",     priority: 0.3,  freq: "yearly"  as const },
    { url: "/terms",       priority: 0.3,  freq: "yearly"  as const },
  ];
  return urls.map((u) => ({
    url: `${base}${u.url}`,
    lastModified: now,
    changeFrequency: u.freq,
    priority: u.priority,
  }));
}
