// /property/new — the Move-In setup flow.
//
// Server Component shell; the wizard itself is a Client Component because it is
// a genuine multi-step form (address search, room list). Authority is NOT
// established here — every step calls a server action that re-checks it, and
// this gate is the courtesy that stops a non-beta visitor meeting a form that
// would refuse on submit.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getMoveInEntryState } from "@/app/property/entry-actions";
import { PropertySetupFlow } from "@/components/property/PropertySetupFlow";
import { PlayShell } from "@/components/ui/play/PlayShell";
import { PublicNav } from "@/components/marketing/PublicNav";
import { buildMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildMetadata({
  title: "Add your home",
  description: "Set up your Move-In Record.",
  path: "/property/new",
  noindex: true,
});

export default async function NewPropertyPage() {
  const state = await getMoveInEntryState();

  if (state.kind === "SIGNED_OUT") redirect("/auth/signin?next=/property/new");
  // Everything else routes through the hub, which owns the copy for each state.
  if (state.kind === "NOT_IN_BETA") redirect("/property");
  if (state.kind === "IN_PROGRESS") {
    redirect(`/property/${state.propertyId}/move-in/${state.inspectionId}`);
  }

  return (
    <PlayShell>
      {/* Auth-aware, like /beta and /community. These routes redirect a
          signed-out visitor to sign-in, so the ONLY person who ever sees this
          nav is signed in — a "Sign in" link here is always wrong. */}
      <PublicNav signInLabel="Portal" signInHref="/portal" />
      <PropertySetupFlow
        existingPropertyId={state.kind === "NO_INSPECTION" ? state.propertyId : null}
        existingPropertyLabel={state.kind === "NO_INSPECTION" ? state.propertyLabel : null}
        existingRoomCount={state.kind === "NO_INSPECTION" ? state.roomCount : 0}
      />
    </PlayShell>
  );
}
