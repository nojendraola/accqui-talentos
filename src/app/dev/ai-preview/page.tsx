// DEV-ONLY preview of the Accqui AI room panel.
//
// Renders RoomAiPanel across its states with SYNTHETIC data so the UI can be
// looked at without a property, without evidence and without spending a model
// call. Returns 404 in production — this is a design surface, not a feature,
// and a route that renders fabricated observations must never be reachable by
// a renter who might mistake them for their own.

import { notFound } from "next/navigation";
import { RoomAiPreview } from "@/components/property/RoomAiPreview";

export const dynamic = "force-dynamic";

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <RoomAiPreview />;
}
