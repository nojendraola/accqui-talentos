import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { CookieBanner } from "@/components/CookieBanner";
import { EssentialCookieNotice } from "@/components/legal/EssentialCookieNotice";
import { productSurface } from "@/lib/product-surface";
import { HashSessionHandler } from "@/components/portal/HashSessionHandler";
import {
  browserIdentityMode,
  browserIdentityUsesSupabase,
} from "@/lib/auth/browser-identity-mode";
import { organizationLD, websiteLD, jsonLd } from "@/lib/seo";
import { productSupabasePublicConfig } from "@/lib/supabase/product-config";
import "./globals.css";

// Play design system — loaded once at the root so every page that opens
// a .dsgn-play scope (homepage today, the funnel + portal after Phase 1,
// the rest after Phase 2) inherits the styles. Scoped CSS, so it never
// affects pages that haven't opted in.
import "./designs/play-base.css";
import "./designs/play/hero.css";
import "./designs/play/depth.css";
import "./designs/play/stakes.css";
import "./designs/play/movein.css";
import "./designs/play/toolkit.css";
import "./designs/play/letters.css";
import "./designs/play/voices.css";
import "./designs/play/closing.css";
import "./designs/play/forms.css";
import "./designs/play/join.css";
import "./designs/play/careers.css";
import "./designs/play/portal.css";
import "./designs/play/inspection.css";
import "./designs/play/move-in-entry.css";
import "./designs/play/auth.css";
import "./designs/play/community.css";
import "./designs/play/prose.css";
import "./designs/play/flow.css";
import "./designs/play/waitlist.css";
import "./designs/play/giveaway.css";
import "./designs/rewards.css";
import "./designs/rewards-home.css";
import "./designs/public-marketplace.css";
import "./legal/policies.css";

const inter = localFont({
  "src": "./fonts/inter/Inter-Variable.ttf",
  "variable": "--font-inter",
  "weight": "100 900",
  "style": "normal",
  "display": "swap",
  "adjustFontFallback": "Arial"
});

const dmSerif = localFont({
  "src": "./fonts/dm-serif-display/DMSerifDisplay-Regular.ttf",
  "variable": "--font-dm-serif",
  "weight": "400",
  "style": "normal",
  "display": "swap",
  "adjustFontFallback": "Times New Roman"
});

// Geometric-rounded display font for the application flow — gives the
// one-question-per-screen surface its friendly, modern-SaaS feel
// (the "Outfit" look) without touching the rest of the editorial site.
const outfit = localFont({
  "src": [
    {
      "path": "./fonts/outfit/Outfit-Variable.ttf",
      "weight": "400",
      "style": "normal"
    },
    {
      "path": "./fonts/outfit/Outfit-Variable.ttf",
      "weight": "500",
      "style": "normal"
    },
    {
      "path": "./fonts/outfit/Outfit-Variable.ttf",
      "weight": "600",
      "style": "normal"
    },
    {
      "path": "./fonts/outfit/Outfit-Variable.ttf",
      "weight": "700",
      "style": "normal"
    },
    {
      "path": "./fonts/outfit/Outfit-Variable.ttf",
      "weight": "800",
      "style": "normal"
    }
  ],
  "variable": "--font-outfit",
  "display": "swap",
  "adjustFontFallback": "Arial"
});

// The public Rewards and Events product uses the same editorial grotesk as
// the new Accqui homepage. Exposing it as a variable keeps Careers and the
// legacy product tools visually untouched until they are deliberately moved.
const archivo = localFont({
  "src": "./fonts/archivo/Archivo-Variable.ttf",
  "variable": "--font-accqui-site",
  "weight": "100 900",
  "style": "normal",
  "display": "swap",
  "adjustFontFallback": "Arial"
});

export const metadata: Metadata = {
  // "TalentOS" is the internal tooling name — it never faces the public
  // (Sprint 3 truth review R3/R7). Tabs and SERPs say Accqui, full stop.
  title: {
    default: "Accqui",
    template: "%s · Accqui",
  },
  description:
    "Rental reviews, renter stories and practical tools for the people who rent in Britain.",
  // Phase 6 audit fix: production fallback changed to accqui.com (was the
  // legacy join.accqui.com subdomain which isn't the canonical host).
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://accqui.com",
  ),
  openGraph: {
    title: "Accqui",
    description:
      "Rental reviews, renter stories and practical tools for renters in Britain.",
    type: "website",
    locale: "en_GB",
  },
  // Promote social cards to large preview (Twitter/X, LinkedIn, iMessage)
  twitter: { card: "summary_large_image" },
  // Favicon stack — the new app-icon mark (final logo) is a raster PNG, so the
  // browser-tab icon is the generated PNG/ICO set (no SVG favicon entry). The
  // old icon.svg remains a file for inline nav use; icon-mark.svg stays the
  // Safari pinned-tab mark.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    // iOS home-screen pins use a dedicated 180×180 PNG (Apple ignores SVG here).
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    // Pinned-tab icon for Safari (monochromatic — the mark-only variant).
    other: [
      { rel: "mask-icon", url: "/icon-mark.svg", color: "#1c2233" },
    ],
  },
};

// Next 15: themeColor/viewport live in a separate `viewport` export.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Edge-to-edge on iPhones with a notch / dynamic island.
  viewportFit: "cover",
  // Match the icon's navy backdrop so the OS chrome and the app icon look
  // like one design system. Was #111 / #0a0a0a — slightly off-brand vs the
  // new logo's navy.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1c2233" },
    { media: "(prefers-color-scheme: dark)", color: "#161a28" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const usesSupabaseIdentity = browserIdentityUsesSupabase(browserIdentityMode());
  let supabaseOrigin: string | null = null;
  if (usesSupabaseIdentity) {
    try { supabaseOrigin = productSupabasePublicConfig().url; } catch { /* public pages can render without auth */ }
  }

  return (
    <html
      lang="en-GB"
      style={{ fontOpticalSizing: "none" }}
      className={`${inter.variable} ${dmSerif.variable} ${outfit.variable} ${archivo.variable} h-full antialiased`}
      data-brand="mission"
      data-scroll-behavior="smooth"
    >
      <head>
        {/* Preconnect to Supabase: cuts ~50-200ms off the first auth/DB
            request by establishing the TCP + TLS handshake before JS runs.
            Only the client-facing Supabase host is relevant here (Resend +
            Cal.com are server-only and won't benefit). */}
        {supabaseOrigin && <link rel="preconnect" href={supabaseOrigin} crossOrigin="anonymous" />}
        {supabaseOrigin && <link rel="dns-prefetch" href={supabaseOrigin} />}
      </head>
      <body className="min-h-full flex flex-col">
        {/* No-JS fallback: Framer Motion sets initial={{opacity:0}} inline on
            every reveal — without JS those styles never animate back, leaving
            the page mostly invisible (real SEO + a11y bug). This forces all
            motion elements visible when scripts can't run.
            <noscript> must live inside <body> (or <head>) — it cannot be a
            direct child of <html> per the HTML spec, which would cause a
            React hydration warning. */}
        <noscript>
          <style
            dangerouslySetInnerHTML={{
              __html:
                ".dsgn-play [style*=\"opacity:0\"],.dsgn-play [style*=\"opacity: 0\"]{opacity:1!important;transform:none!important;}",
            }}
          />
        </noscript>
        {/* Global Supabase implicit-flow session recovery: if any page receives
            an #access_token=… in its URL hash (Supabase's fallback when the
            redirect_to wasn't allowlisted), this client component captures it
            into cookies + refreshes. Mounted in the root layout so EVERY page
            self-heals, not just /portal. No-op when the hash is empty. */}
        {usesSupabaseIdentity && <HashSessionHandler />}
        {children}
        {productSurface() === "careers" ? <CookieBanner /> : <EssentialCookieNotice />}
        {/* JSON-LD structured data: Organization + WebSite. Rendered server-
            side, never re-renders on the client — no hydration risk.
            Helps Google Knowledge Panel + rich-snippet eligibility. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(organizationLD()) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(websiteLD()) }}
        />
      </body>
    </html>
  );
}
