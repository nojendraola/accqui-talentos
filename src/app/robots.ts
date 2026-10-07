import type { MetadataRoute } from "next";
import { productCanonicalOrigin } from "@/lib/product-surface";

// Generates /robots.txt — tells search engines what they can crawl.
// Admin + API + auth + portal routes are excluded; everything public is open.
//
// Phase 6 audit fix: /portal and /portal/ added to disallow list (was
// only /portal/data). The portal is auth-gated and shouldn't waste crawl
// budget. Production domain fallback changed to accqui.com.
export default function robots(): MetadataRoute.Robots {
  const base = productCanonicalOrigin(process.env);
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin", "/admin/", "/api/", "/auth/", "/portal", "/portal/",
          "/community", "/feedback", "/beta", "/property", "/record",
          "/app", "/partners/portal", "/offers-desk", "/staff", "/unsubscribe",
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
