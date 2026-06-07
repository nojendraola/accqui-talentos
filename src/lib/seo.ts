// Shared SEO helpers: canonical-URL metadata builder + JSON-LD generators.
//
// Why centralised: in Phase 4 every page needs to ship alternates.canonical
// to prevent duplicate-content penalties (esp. for ?utm_ traffic). Doing it
// per-page is error-prone; this helper makes the common case one line.
//
// All structured data follows schema.org conventions for crawler-friendly
// rich snippets (Organization, WebSite, JobPosting, Article, BreadcrumbList).

import type { Metadata } from "next";

/** Resolve the site origin from env, defaulting to the production domain.
 *  Phase 6 audit fix: production fallback changed to accqui.com (was
 *  join.accqui.com which is not the canonical production host). */
export function siteOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://accqui.com"
  );
}

/** Build an absolute URL from a path (canonical / Open Graph). */
export function absoluteUrl(path: string): string {
  const origin = siteOrigin();
  const normalised = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${normalised}`;
}

/**
 * Build a page Metadata object with a sensible defaults baked in:
 *   - canonical URL set via `alternates.canonical`
 *   - OG/Twitter title + description mirror the page values
 *
 * Per-page just declares title + description + path; the rest is consistent.
 */
export function buildMetadata({
  title,
  description,
  path,
  noindex,
  ogType,
}: {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
  ogType?: "website" | "article";
}): Metadata {
  const url = absoluteUrl(path);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      type: ogType ?? "website",
      locale: "en_GB",
      siteName: "Accqui",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
    ...(noindex && { robots: { index: false, follow: false } }),
  };
}

// ── JSON-LD generators ─────────────────────────────────────────────────────
// All return objects ready to be JSON.stringify'd into a <script type="application/ld+json">.

export interface OrgLD {
  "@context": "https://schema.org";
  "@type": "Organization";
  name: string;
  url: string;
  email: string;
  logo: string;
  description: string;
  foundingDate: string;
  foundingLocation: { "@type": "Place"; name: string };
  sameAs?: string[];
}

export function organizationLD(): OrgLD {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Accqui",
    url: origin,
    email: "hello@accqui.com",
    logo: `${origin}/icon-512.png`,
    description:
      "A movement, a method, and a tool — for UK tenants who deserve better. Coming to Leeds, 2026.",
    foundingDate: "2026",
    foundingLocation: { "@type": "Place", name: "Leeds, United Kingdom" },
  };
}

export interface WebSiteLD {
  "@context": "https://schema.org";
  "@type": "WebSite";
  name: string;
  url: string;
  inLanguage: string;
  publisher: { "@type": "Organization"; name: string };
}

export function websiteLD(): WebSiteLD {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Accqui",
    url: origin,
    inLanguage: "en-GB",
    publisher: { "@type": "Organization", name: "Accqui" },
  };
}

export interface ArticleLD {
  "@context": "https://schema.org";
  "@type": "Article";
  headline: string;
  description?: string;
  datePublished?: string;
  dateModified?: string;
  author?: { "@type": "Person"; name: string };
  publisher: { "@type": "Organization"; name: string; logo: { "@type": "ImageObject"; url: string } };
  mainEntityOfPage: { "@type": "WebPage"; "@id": string };
}

export function articleLD({
  title,
  description,
  publishedAt,
  updatedAt,
  authorName,
  path,
}: {
  title: string;
  description?: string;
  publishedAt?: string;
  updatedAt?: string;
  authorName?: string;
  path: string;
}): ArticleLD {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: title,
    ...(description && { description }),
    ...(publishedAt && { datePublished: publishedAt }),
    ...(updatedAt && { dateModified: updatedAt }),
    ...(authorName && {
      author: { "@type": "Person", name: authorName },
    }),
    publisher: {
      "@type": "Organization",
      name: "Accqui",
      logo: { "@type": "ImageObject", url: `${origin}/icon-512.png` },
    },
    mainEntityOfPage: { "@type": "WebPage", "@id": absoluteUrl(path) },
  };
}

/**
 * Renders JSON-LD as the inner HTML of a <script type="application/ld+json">.
 * Use:  <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(orgLD()) }} />
 * Stringification escapes < to prevent inline-HTML injection in JSON values.
 */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
