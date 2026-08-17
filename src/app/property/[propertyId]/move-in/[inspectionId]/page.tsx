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

  const result = await getInspectionView(inspectionId);
  if (!result.ok) {
    if (result.reason === "READ_FAILED") {
      // A database read broke. Surface it HONESTLY — never the dashboard with an
      // empty, 0%-progress record (a fabricated inspection), and never a 404 that
      // would tell the renter their move-in does not exist when the truth is that
      // a query failed. A refresh re-runs the read. Same distinction the native
      // route draws (READ_FAILED → 500, not 404).
      return (
        <PlayShell>
          <section role="alert" aria-live="polite" className="insp__read-error">
            <h1>We couldn&apos;t load your move-in</h1>
            <p>Something went wrong on our side. Refresh to try again.</p>
            <a href={`/property/${propertyId}/move-in/${inspectionId}`}>Refresh</a>
          </section>
        </PlayShell>
      );
    }
    // NOT_FOUND covers: no such inspection, not an occupant, occupancy outside
    // the window — deliberately indistinguishable so this is not an existence oracle.
    notFound();
  }

  const view = result.data;
  // A propertyId in the URL that doesn't match the inspection's own property is
  // a confusing (not dangerous) URL — authority came from the inspection itself.
  if (view.propertyId !== propertyId) notFound();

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
