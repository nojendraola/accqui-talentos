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

export default function ScannerLayout({ children }: { children: React.ReactNode }) {
  if (!isEventsSurfaceEnabled() || !scanningAvailable()) notFound();
  return (
    <div className="sc-page">
      <p className="sc-banner" role="note">Development scanner. Test tickets only; not valid for entry.</p>
      {children}
    </div>
  );
}
