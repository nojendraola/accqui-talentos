// The door scanner. DEVELOPMENT PREVIEW ONLY; fails closed elsewhere.
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { isPreviewEnabled } from "@/lib/events/preview-fixtures";
import { scanningAvailable } from "@/lib/events/scanning/server";
import "@/app/designs/scanner.css";

export const metadata: Metadata = {
  title: "Accqui scanner (development)",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#101425" };

export default function ScannerLayout({ children }: { children: React.ReactNode }) {
  if (!isPreviewEnabled() || !scanningAvailable()) notFound();
  return (
    <div className="sc-page">
      <p className="sc-banner" role="note">Development scanner. Test tickets only; not valid for entry.</p>
      {children}
    </div>
  );
}
