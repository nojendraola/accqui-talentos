import type { Metadata } from "next";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;
export const metadata: Metadata = buildMetadata({
  title: "Accqui — Renting in Britain. Listening first.",
  description: "Rental reviews, renter stories and practical tools. Accqui is listening to the people who rent in Britain.",
  path: "/",
});
export default function Page() { return <DesignPlay />; }
