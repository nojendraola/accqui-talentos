import type { MetadataRoute } from "next";
import { CAREER_VACANCIES } from "@/lib/careers/vacancies";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";
import { productCanonicalOrigin, productRouteDecision, productSurface, mainRewardsRoutes } from "@/lib/product-surface";

// Index only canonical public pages actually served by this product.
// Account, admin, preview, token and booking-confirmation routes are omitted.
export default function sitemap(): MetadataRoute.Sitemap {
  const surface = productSurface();
  const base = productCanonicalOrigin(process.env);
  const paths = [
    "/", "/rent-rewards", "/partners", "/events", "/review", "/waitlist",
    "/careers", "/join/apply", "/story", "/heard", "/privacy", "/terms",
    "/support", "/account-deletion", "/cookies", "/refunds", "/accessibility",
    ...CAREER_VACANCIES.map(vacancy => `/careers/${vacancy.id}`),
    ...LEEDS_PARTNER_SHOWCASE.map(partner => `/rent-rewards/partners/${partner.id}`),
  ];
  return paths.filter(path => productRouteDecision(surface, path, {
    mainRewards: mainRewardsRoutes(process.env),
  }).action === "allow").map(path => ({
    url: base + path, changeFrequency: "weekly", priority: path === "/" ? 1 : 0.7,
  }));
}
