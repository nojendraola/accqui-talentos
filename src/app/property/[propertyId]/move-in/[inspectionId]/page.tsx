// /property/[propertyId]/move-in/[inspectionId] — the Move-In dashboard.
//
// Server Component. Params are async in this Next version — see
// node_modules/next/dist/docs for the route conventions.
//
// ACCESS: getInspectionView() returns null unless the caller holds an occupancy
// at the inspection's property AND that occupancy's period overlaps the
// inspection window. A current occupant who moved in after this move-in closed
// gets notFound(), not a redacted page — there is nothing here they are entitled
// to know about.
//
// The propertyId in the URL is presentational only. Authority is resolved from
// the INSPECTION's own property_id, so swapping the propertyId segment changes
// nothing; the mismatch check below just avoids rendering a confusing URL.

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getInspectionView } from "@/app/property/inspection-actions";
import { isAiBetaVisible } from "@/lib/property/ai-beta";
import { getActiveCaptureSession } from "@/app/property/capture-actions";
import { isCaptureEnabled } from "@/lib/property/capture-session";
import { InspectionDashboard } from "@/components/property/InspectionDashboard";
import { PlayShell } from "@/components/ui/play/PlayShell";
import { buildMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildMetadata({
  title: "Move-In",
  description: "Your room-by-room move-in record.",
  path: "/property",
  noindex: true, // private surface — never for search engines
});

export default async function MoveInInspectionPage({
  params,
}: {
  params: Promise<{ propertyId: string; inspectionId: string }>;
}) {
  const { propertyId, inspectionId } = await params;

  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(
      `/auth/signin?next=/property/${propertyId}/move-in/${inspectionId}`,
    );
  }

  const view = await getInspectionView(inspectionId);
  // Covers: no such inspection, not an occupant, occupancy outside the window,
  // and a propertyId that doesn't match the inspection's own property.
  if (!view || view.propertyId !== propertyId) notFound();

  // The flag is resolved server-side and passed down for rendering only — the
  // capture server actions re-check it themselves, so hiding the UI is never
  // the control.
  const captureEnabled = isCaptureEnabled();
  const session = captureEnabled ? await getActiveCaptureSession(inspectionId) : null;

  // AI is gated on BOTH the global flag and beta membership. Resolved here for
  // rendering only — every AI server action re-checks its own authority, so a
  // `true` never substitutes for one.
  const aiVisible = await isAiBetaVisible(user.id);

  return (
    <PlayShell>
      <InspectionDashboard
        view={view}
        captureEnabled={captureEnabled}
        initialSession={session}
        aiVisible={aiVisible}
      />
    </PlayShell>
  );
}
