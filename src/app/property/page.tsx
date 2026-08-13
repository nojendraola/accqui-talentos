// /property — the Move-In hub. The front door to the property-first product.
//
// Four deterministic states, all decided by `getMoveInEntryState()` so this page
// never assembles an answer from separate reads that could disagree:
//
//   signed out    → sign in, and come straight back here
//   not in beta   → an honest holding message, never a 404 and never a hint
//                   that a beta exists and they are outside it
//   no property   → "Add your home"
//   no inspection → "Start your Move-In Record"
//   in progress   → "Continue your Move-In Record"
//
// Server Component. The only client work in this whole flow is the setup wizard.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getMoveInEntryState } from "@/app/property/entry-actions";
import { formatWindowEnd } from "@/lib/property/entry-state";
import { PlayShell } from "@/components/ui/play/PlayShell";
import { PlayLinkButton } from "@/components/ui/play/PlayButton";
import { PublicNav } from "@/components/marketing/PublicNav";
import { buildMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildMetadata({
  title: "Your Move-In Record",
  description: "Document the condition of your home, room by room.",
  path: "/property",
  noindex: true, // private surface — never for search engines
});

export default async function PropertyHubPage() {
  const state = await getMoveInEntryState();

  if (state.kind === "SIGNED_OUT") redirect("/auth/signin?next=/property");

  return (
    <PlayShell>
      {/* Auth-aware, like /beta and /community. These routes redirect a
          signed-out visitor to sign-in, so the ONLY person who ever sees this
          nav is signed in — a "Sign in" link here is always wrong. */}
      <PublicNav signInLabel="Portal" signInHref="/portal" />
      <div className="mi-hub">
        <header className="mi-hub__head">
          <span className="play-eyebrow">Move-In Record</span>
          <h1 className="mi-hub__h1">Your home, documented.</h1>
          <p className="mi-hub__lede">
            A room-by-room record of the condition you moved into — photographs and
            walkthroughs, dated and kept as they were taken.
          </p>
        </header>

        {state.kind === "NOT_IN_BETA" && (
          <section className="mi-card" aria-labelledby="mi-holding">
            <h2 id="mi-holding" className="mi-card__h2">Not open yet</h2>
            <p className="mi-card__body">
              Move-In Records aren&apos;t available on your account yet. We&apos;re
              testing this with a small group first, and opening it up carefully.
            </p>
            <p className="mi-card__body">
              <Link href="/feedback" className="mi-link">
                Tell us what you&apos;d want from it
              </Link>{" "}
              — that&apos;s what decides what we build next.
            </p>
          </section>
        )}

        {state.kind === "NO_PROPERTY" && (
          <section className="mi-card" aria-labelledby="mi-start">
            <h2 id="mi-start" className="mi-card__h2">Add your home</h2>
            <p className="mi-card__body">
              Takes a couple of minutes: find your address, tell us when you moved
              in, and list the rooms you want to document.
            </p>
            <PlayLinkButton href="/property/new" className="mi-card__cta">
              Add your home
            </PlayLinkButton>
          </section>
        )}

        {state.kind === "NO_INSPECTION" && (
          <section className="mi-card" aria-labelledby="mi-open">
            <h2 id="mi-open" className="mi-card__h2">Start your Move-In Record</h2>
            <p className="mi-card__address">{state.propertyLabel}</p>
            <p className="mi-card__body">
              {state.roomCount > 0
                ? `${state.roomCount} ${state.roomCount === 1 ? "room" : "rooms"} ready to document.`
                : "Add the rooms you want to document, then start."}
            </p>
            <PlayLinkButton
              href={state.roomCount > 0 ? `/property/new?propertyId=${state.propertyId}&step=start` : "/property/new"}
              className="mi-card__cta"
            >
              {state.roomCount > 0 ? "Start your Move-In Record" : "Add your rooms"}
            </PlayLinkButton>
          </section>
        )}

        {state.kind === "IN_PROGRESS" && (
          <section className="mi-card" aria-labelledby="mi-continue">
            <h2 id="mi-continue" className="mi-card__h2">Continue your Move-In Record</h2>
            <p className="mi-card__address">{state.propertyLabel}</p>
            <p className="mi-card__body">
              You have until {formatWindowEnd(state.windowEndsAt)} to finish this one.
            </p>
            <PlayLinkButton
              href={`/property/${state.propertyId}/move-in/${state.inspectionId}`}
              className="mi-card__cta"
            >
              Continue
            </PlayLinkButton>
          </section>
        )}
      </div>
    </PlayShell>
  );
}
