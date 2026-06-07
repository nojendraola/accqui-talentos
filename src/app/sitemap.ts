import type { MetadataRoute } from "next";

// Generates /sitemap.xml — lists public URLs for search engines.
// Admin / API / auth-gated pages excluded.
export default function sitemap(): MetadataRoute.Sitemap {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://join.accqui.com";
  const now = new Date();
  const urls = [
    { url: "/",            priority: 1.0, freq: "weekly"  as const },
    { url: "/join",        priority: 0.9, freq: "weekly"  as const },
    { url: "/join/apply",  priority: 0.95, freq: "weekly" as const },
    { url: "/portal",      priority: 0.7, freq: "monthly" as const },
    { url: "/beta",        priority: 0.7, freq: "monthly" as const },
    { url: "/community",   priority: 0.7, freq: "weekly"  as const },
    { url: "/feedback",    priority: 0.6, freq: "monthly" as const },
    { url: "/privacy",     priority: 0.3, freq: "yearly"  as const },
  ];
  return urls.map((u) => ({
    url: `${base}${u.url}`,
    lastModified: now,
    changeFrequency: u.freq,
    priority: u.priority,
  }));
}
