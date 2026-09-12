import type { MetadataRoute } from "next";

// PWA manifest — also gives mobile browsers the theme colour for the
// address-bar chrome, and lets users "Add to Home Screen".
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Accqui Renter Intelligence",
    short_name: "Accqui",
    description:
      "Rent intelligence, local discovery and transparent rewards for renters.",
    start_url: "/",
    display: "standalone",
    background_color: "#F7F6F3", // --paper
    theme_color: "#1c2233", // matches the icon's navy background for native chrome
    lang: "en-GB",
    shortcuts: [
      { name: "Accqui Rewards", short_name: "Rewards", url: "/app" },
      { name: "Review my rent", short_name: "Rent review", url: "/review" },
      { name: "Partner portal", short_name: "Partners", url: "/partners/portal" },
    ],
    icons: [
      // The app icon (final logo) is a raster PNG; PWA install / home-screen
      // use the generated PNG set below.
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // Maskable variant — Android/PWA will crop to a safe-area circle, so the
      // mark itself sits well inside the navy square (we already have generous
      // padding around the A).
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      // Last-resort favicon for ancient browsers.
      { src: "/favicon.ico", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
    ],
  };
}
