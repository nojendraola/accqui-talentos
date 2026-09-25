import type { MetadataRoute } from "next";
import { CAREER_VACANCIES } from "@/lib/careers/vacancies";

// Generates /sitemap.xml for the active public product journeys.
// Admin, API, authentication and dormant product routes stay out of search.
export default function sitemap(): MetadataRoute.Sitemap {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://accqui.com";
  const now = new Date();
  const urls = [
    { url: "/",            priority: 1.0,  freq: "weekly"  as const },
    { url: "/rent-rewards", priority: 0.95, freq: "weekly" as const },
    { url: "/review",      priority: 0.95, freq: "weekly"  as const },
    { url: "/partners",    priority: 0.9,  freq: "weekly"  as const },
    { url: "/waitlist",    priority: 0.9,  freq: "weekly"  as const },
    { url: "/careers",     priority: 0.9,  freq: "weekly"  as const },
    { url: "/join/apply",  priority: 0.85, freq: "weekly"  as const },
    { url: "/story",       priority: 0.8,  freq: "monthly" as const },
    { url: "/heard",       priority: 0.75, freq: "monthly" as const },
    { url: "/privacy",     priority: 0.3,  freq: "yearly"  as const },
    { url: "/support",     priority: 0.3,  freq: "yearly"  as const },
    { url: "/account-deletion", priority: 0.3, freq: "yearly" as const },
    { url: "/terms",       priority: 0.3,  freq: "yearly"  as const },
    ...CAREER_VACANCIES.map((vacancy) => ({
      url: `/careers/${vacancy.id}`,
      priority: 0.75,
      freq: "weekly" as const,
    })),
  ];
  return urls.map((u) => ({
    url: `${base}${u.url}`,
    lastModified: now,
    changeFrequency: u.freq,
    priority: u.priority,
  }));
}
