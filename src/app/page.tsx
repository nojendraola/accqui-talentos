import type { Metadata } from "next";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";

// All Play CSS modules are loaded once in the root layout. This page only
// needs to render the homepage composition.

export const metadata: Metadata = {
  title: "Accqui — Renting in Britain is broken. We're fixing it.",
  description:
    "A movement, a method, and a tool — for the eleven million UK tenants who deserve better. Document your move-in, draft the letters that work, keep your tenancy on the record. Coming to Leeds, 2026.",
  openGraph: {
    title: "Accqui — Renting in Britain is broken. We're fixing it.",
    description: "A movement, a method, and a tool for UK tenants. Coming to Leeds, 2026.",
    type: "website",
    locale: "en_GB",
    siteName: "Accqui",
  },
};

export default function Home() {
  return <DesignPlay />;
}
