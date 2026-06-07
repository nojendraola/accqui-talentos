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
    theme_color: "#111111", // --ink
    lang: "en-GB",
    icons: [
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
