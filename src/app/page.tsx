import type { Metadata } from "next";
import { connection } from "next/server";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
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

export default async function Page() {
  await connection();
  return <DesignPlay eventsEnabled={isEventsSurfaceEnabled()} />;
}
