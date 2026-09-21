// The door scanner. DEVELOPMENT PREVIEW ONLY; fails closed elsewhere.
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
import { scanningAvailable } from "@/lib/events/scanning/server";
import "@/app/designs/scanner.css";

export const metadata: Metadata = {
  title: "Accqui scanner (development)",
  robots: { index: false, follow: false },
  // Installable on its own scope: a Home Screen / installed app is what gets
  // persistent storage on iPhone and, usually, on Android.
  manifest: "/scanner.webmanifest",
  appleWebApp: { capable: true, title: "Accqui scanner", statusBarStyle: "default" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#101425" };

// The gate below reads the ENVIRONMENT, so it has to run per request. This
// layout is not async, so Next renders it statically and bakes in whatever the
// flags said at BUILD time — which is nothing, because these are runtime
// variables. Measured: in one deployment, from one set of flags, the scanner
// API answered 401 (available) while this page answered 404 (not available).
//
// A feature gate that can be frozen into a build is not a feature gate.
export const dynamic = "force-dynamic";

export default function ScannerLayout({ children }: { children: React.ReactNode }) {
  if (!isEventsSurfaceEnabled() || !scanningAvailable()) notFound();
  return (
    <div className="sc-page">
      <p className="sc-banner" role="note">Development scanner. Test tickets only; not valid for entry.</p>
      {children}
    </div>
  );
}
