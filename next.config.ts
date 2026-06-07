import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Optimize heavy packages — tree-shake to only the modules actually used.
  // motion/react is the heaviest client dep; this cuts ~30-40 kB from first-load JS.
  experimental: {
    optimizePackageImports: ["motion/react", "@supabase/supabase-js", "lucide-react"],
  },

  // Image optimization: allow Supabase storage CDN as an external image source.
  // When real user photos/assets land they'll go through next/image automatically.
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
    // Serve modern AVIF + WebP when supported.
    formats: ["image/avif", "image/webp"],
  },
};

export default nextConfig;
