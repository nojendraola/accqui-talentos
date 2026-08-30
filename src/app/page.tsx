import type { Metadata } from "next";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;

export const metadata: Metadata = {
  ...buildMetadata({
    title: "Accqui: The renter intelligence platform",
    description:
      "Structured renter intelligence, AI-assisted talent operations, and accountable research workflows for the UK rental market.",
    path: "/",
  }),
  title: { absolute: "Accqui: The renter intelligence platform" },
};

export default function Page() {
  return <DesignPlay />;
}
