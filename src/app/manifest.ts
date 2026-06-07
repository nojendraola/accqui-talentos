import type { MetadataRoute } from "next";

// PWA manifest — also gives mobile browsers the theme colour for the
// address-bar chrome, and lets users "Add to Home Screen".
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Accqui — Renting on the Record",
    short_name: "Accqui",
    description:
      "A movement, a method, and a tool — for the eleven million UK tenants who deserve better. Coming to Leeds, 2026.",
    start_url: "/",
    display: "standalone",
    background_color: "#F7F6F3", // --paper
    theme_color: "#1c2233", // matches the icon's navy background for native chrome
    lang: "en-GB",
    icons: [
      // Vector master — used wherever the browser supports it (modern Safari,
      // Chrome, Firefox, Edge). Crisp at any size.
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      // Raster fallbacks for older browsers + native app contexts (PWA install,
      // Android home-screen, etc.). Apple specifically wants the
      // apple-touch-icon to be a separate file.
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
