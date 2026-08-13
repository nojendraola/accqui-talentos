"use client";

// DEV-ONLY. Renders RoomAiPanel across its states with synthetic data.
//
// Every string below is invented for layout review. Nothing here touches a
// database, a model or a renter's evidence — and the wrapper labels it loudly,
// because a screenshot of fabricated observations is exactly the kind of thing
// that ends up in a deck captioned "our AI found this".

import { RoomAiPanel } from "@/components/property/RoomAiPanel";
import type { RoomAiView } from "@/lib/property/ai-room-view";

const base: RoomAiView = {
  inspectionRoomId: "preview",
  state: "READY_FOR_ANALYSIS",
  canAnalyse: true,
  hasNewEvidence: false,
  run: null,
  observations: [],
  summary: {
    photoCount: 4, videoCount: 1, eligibleCount: 5,
    pendingReviewCount: 0, limitedEvidenceCount: 0,
  },
};

const observation = (over: Partial<RoomAiView["observations"][number]> = {}) => ({
  id: `obs-${Math.random().toString(36).slice(2, 8)}`,
  displayCategory: "Water-stain-like marking",
  descriptionAi:
    "A brown, irregular marking is visible on the ceiling near the corner above the shower. " +
    "It appears consistent with water staining.",
  locationDescription: "Ceiling, above the shower",
  evidenceQuality: "USABLE" as const,
  reviewStatus: "PENDING_REVIEW",
  sources: [
    { label: "Photo 1", kind: "PHOTO" as const, previewUrl: null },
    { label: "Walkthrough", kind: "VIDEO" as const, previewUrl: null },
  ],
  acceptedFinding: null,
  ...over,
});

const STATES: Array<{ title: string; note: string; view: RoomAiView }> = [
  {
    title: "1 · Ready for review",
    note: "Evidence captured. The offer is explicit — no silent spend on upload.",
    view: base,
  },
  {
    title: "2 · Analysing",
    note: "Async. The renter can walk to the next room; the run lives server-side.",
    view: { ...base, state: "ANALYSING", canAnalyse: false,
      run: { state: "RUNNING", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: false, safeError: null } },
  },
  {
    title: "3 · Suggestions to review",
    note: "Suggestions, not findings. Nothing enters the record until a button is pressed.",
    view: { ...base, state: "REVIEW_READY", canAnalyse: false,
      run: { state: "SUCCEEDED", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: false, safeError: null },
      observations: [observation(), observation({
        displayCategory: "Sealant appears worn",
        descriptionAi: "The sealant along the bath edge appears discoloured and lifting in places.",
        locationDescription: "Along the bath edge",
        sources: [{ label: "Photo 3", kind: "PHOTO", previewUrl: null }],
      })],
      summary: { ...base.summary, pendingReviewCount: 2 } },
  },
  {
    title: "4 · Needs clearer evidence (the coaching state)",
    note: "LIMITED evidence becomes a request for a better photo — not a confident claim.",
    view: { ...base, state: "ACTION_NEEDED", canAnalyse: false,
      run: { state: "SUCCEEDED", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: false, safeError: null },
      observations: [observation({
        evidenceQuality: "LIMITED",
        displayCategory: "Possible damp-like marking",
        locationDescription: "Near the window seal",
      })],
      summary: { ...base.summary, pendingReviewCount: 1, limitedEvidenceCount: 1 } },
  },
  {
    title: "5 · Added to the record",
    note: "Renter's own wording. AI text stays frozen on the observation.",
    view: { ...base, state: "COMPLETE", canAnalyse: false,
      run: { state: "SUCCEEDED", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: false, safeError: null },
      observations: [observation({
        reviewStatus: "ACCEPTED",
        acceptedFinding: { id: "f1", status: "DOCUMENTED",
          description: "Brown mark on the bathroom ceiling above the shower, noticed on move-in day." },
      })] },
  },
  {
    title: "6 · Zero observations",
    note: "Deliberately NOT 'no problems found'. The model didn't suggest anything; that isn't a clean bill of health.",
    view: { ...base, state: "COMPLETE", canAnalyse: false,
      run: { state: "SUCCEEDED", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: false, safeError: null } },
  },
  {
    title: "7 · Failure",
    note: "Leads with the evidence being safe. Never names Gemini, Vertex or Google.",
    view: { ...base, state: "FAILED_RETRYABLE", canAnalyse: false,
      run: { state: "FAILED", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: true,
        safeError: "AI review is busy right now. Your evidence is safe — try again shortly." } },
  },
  {
    title: "8 · New evidence added",
    note: "A new photo means a new logical run. The old review is kept, never rewritten.",
    view: { ...base, state: "READY_FOR_ANALYSIS", canAnalyse: true, hasNewEvidence: true,
      run: { state: "SUCCEEDED", requestedAt: null, startedAt: null, finishedAt: null,
        retryAllowed: false, safeError: null } },
  },
];

export function RoomAiPreview() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-6 rounded-xl border border-amber-400 bg-amber-50 p-4">
        <p className="text-sm font-semibold text-amber-900">
          Design preview · synthetic data · dev only
        </p>
        <p className="mt-1 text-sm text-amber-900/80">
          Every observation below is invented for layout review. No property, no evidence, no
          model call. This route 404s in production.
        </p>
      </div>

      <h1 className="text-xl font-semibold">Accqui AI — room panel states</h1>
      <p className="mt-1 text-sm text-black/60">
        Mobile-first: view this at a phone width to see the real target layout.
      </p>

      <div className="mt-6 space-y-10">
        {STATES.map((s) => (
          <div key={s.title}>
            <h2 className="text-sm font-semibold text-black/80">{s.title}</h2>
            <p className="mb-2 text-xs text-black/50">{s.note}</p>
            <RoomAiPanel
              inspectionId="00000000-0000-4000-8000-000000000000"
              inspectionRoomId="00000000-0000-4000-8000-000000000001"
              roomName="Bathroom"
              initialView={s.view}
              onCaptureMore={() => alert("Would open LiveCamera for this room")}
            />
          </div>
        ))}
      </div>
    </main>
  );
}
