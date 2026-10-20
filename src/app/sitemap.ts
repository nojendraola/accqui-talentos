import type { MetadataRoute } from "next";
import { CAREER_VACANCIES } from "@/lib/careers/vacancies";
import { listPublicPartners, publicPartnerHref } from "@/lib/rewards/public-catalogue";
import { productCanonicalOrigin, productRouteDecision, productSurface, mainRewardsRoutes } from "@/lib/product-surface";

// Index only canonical public pages actually served by this product.
// Account, admin, preview, token and booking-confirmation routes are omitted.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const surface = productSurface();
  const base = productCanonicalOrigin(process.env);
  const rewardsAllowed = productRouteDecision(surface, "/rent-rewards", { mainRewards: mainRewardsRoutes(process.env) }).action === "allow";
  const catalogue = rewardsAllowed ? await listPublicPartners() : undefined;
  // Failed reads must fail this response so an outage cannot publish a sitemap
  // that falsely claims every partner has been withdrawn.
  if (catalogue?.state === "unavailable") throw new Error("Public catalogue sitemap is temporarily unavailable");
  const paths = [
    "/", "/rewards", "/rent-rewards", "/partners", "/review", "/waitlist",
    "/careers", "/join/apply", "/story", "/heard", "/privacy", "/terms",
    "/support", "/account-deletion", "/cookies", "/refunds", "/accessibility",
    ...CAREER_VACANCIES.map(vacancy => `/careers/${vacancy.id}`),
    ...(catalogue?.state === "ready" ? catalogue.partners.map(publicPartnerHref) : []),
  ];
  return paths.filter(path => productRouteDecision(surface, path, {
    mainRewards: mainRewardsRoutes(process.env),
  }).action === "allow").map(path => ({
    url: base + path, changeFrequency: "weekly", priority: path === "/" ? 1 : 0.7,
  }));
}
