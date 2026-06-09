"use client";

// Chooses which application flow to render.
//   default                     → new ApplicationFlow (one-question-per-screen)
//   ?legacy=1 in the URL         → old ApplicationWizard (6-step), kept as a
//                                  fallback during the rebuild until retired.
//
// Reads the flag from the URL on the client so the page entry can remain a
// server component.

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ApplicationWizard } from "./ApplicationWizard";
import { ApplicationFlow } from "./flow/FlowEngine";

function Inner() {
  const params = useSearchParams();
  const legacy = params.get("legacy") === "1";
  return legacy ? <ApplicationWizard /> : <ApplicationFlow />;
}

export function ApplyEntry() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
