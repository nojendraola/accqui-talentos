import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cloud Run uses Next's traced standalone server. The same image is promoted
  // between candidate and production instead of rebuilding at cutover time.
  output: "standalone",

  // These server-only packages open sockets and use ADC at runtime. Keep them
  // out of Turbopack's compilation graph while retaining them in standalone
  // output through Next's server dependency tracing.
  serverExternalPackages: ["@google-cloud/cloud-sql-connector", "pg"],

  // Protect clients from stale Server Action and asset references during a
  // rolling Cloud Run deployment. Cloud Build supplies the immutable image tag.
  deploymentId: process.env.DEPLOYMENT_VERSION,

  // This repository is sometimes checked out below a home directory that has
  // its own unrelated package-lock.json. Pinning the root prevents Turbopack
  // and the Netlify adapter from writing or deploying another project's .next.
  turbopack: {
    root: process.cwd(),
  },

  // Next 16 BLOCKS cross-origin access to dev resources, and "cross-origin"
  // here means the host in the address bar differs from the one the dev server
  // considers its own. Opening the dev server at http://127.0.0.1:PORT rather
  // than http://localhost:PORT is enough to trigger it — and the symptom is not
  // an error page. The document renders server-side and then simply NEVER
  // HYDRATES: no React root attaches, no button works, client-only components
  // never appear, and the console shows nothing but a failed HMR WebSocket,
  // which is a consequence rather than the cause.
  //
  // Measured: the same page at `localhost` hydrates and at `127.0.0.1` does
  // not, under both Turbopack and webpack, on a two-file app with none of this
  // repository's code in it.
  //
  // Listing the loopback hosts makes either spelling work, which matters
  // because tooling defaults disagree — Playwright's baseURL, curl scripts and
  // people's bookmarks are not all going to say the same thing.
  allowedDevOrigins: ["127.0.0.1", "localhost", "[::1]"],

  // Keep paused product areas recoverable in code while exposing only the
  // three approved journeys in the live application. These are temporary
  // redirects so a future reactivation does not fight a cached 308.
  async redirects() {
    return [
      { source: "/home", destination: "/", permanent: false },
      { source: "/community/:path*", destination: "/", permanent: false },
      { source: "/feedback", destination: "/", permanent: false },
      { source: "/beta", destination: "/review", permanent: false },
      { source: "/property/:path*", destination: "/portal", permanent: false },
      { source: "/record/:path*", destination: "/portal", permanent: false },
      { source: "/giveaway-terms", destination: "/terms", permanent: false },
      { source: "/admin/restart-london", destination: "/admin", permanent: false },
      { source: "/admin/intelligence", destination: "/admin", permanent: false },
      { source: "/admin/contributors", destination: "/admin", permanent: false },
      { source: "/admin/ambassadors", destination: "/admin", permanent: false },
      { source: "/admin/community", destination: "/admin", permanent: false },
      { source: "/admin/beta-cohort", destination: "/admin", permanent: false },
      { source: "/admin/bugs", destination: "/admin", permanent: false },
    ];
  },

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
