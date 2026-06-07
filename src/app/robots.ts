import type { MetadataRoute } from "next";

// Generates /robots.txt — tells search engines what they can crawl.
// Admin + API routes are excluded; everything public is open.
export default function robots(): MetadataRoute.Robots {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://join.accqui.com";
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/admin/", "/api/", "/auth/", "/portal/data"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
