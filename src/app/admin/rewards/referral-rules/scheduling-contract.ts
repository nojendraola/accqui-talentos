// Local web draft validation only. This is not a backend campaign, enrollment,
// qualification or award contract, and must never be sent as a rule payload.
export const TIMING_FIELD_LABELS = {
  startsAt: "Campaign starts (UTC)",
  signupClosesAt: "Signup closes (UTC)",
  completionClosesAt: "Shared completion closes (UTC)",
} as const;

export type TimingField = keyof typeof TIMING_FIELD_LABELS;
export type TimingDraft = Record<TimingField, string>;
export type TimingErrors = Partial<Record<TimingField, string>>;
export type LocalTimingPreview = TimingDraft & { sharedGraceMilliseconds: number };
export type TimingPlannerState = {
  draft: TimingDraft;
  preview?: LocalTimingPreview;
  errors?: TimingErrors;
};
export type TimingPlannerAction =
  | { type: "edit"; field: TimingField; value: string }
  | { type: "preview" };

// Accept seconds or exactly three fractional digits, with an explicit Z only.
// Round-trip comparison rejects Date.parse's normalisation of impossible dates.
export function parseDraftUtcTimestamp(value: string): number | null {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;
  const canonical = value.includes(".") ? value : value.replace("Z", ".000Z");
  return new Date(milliseconds).toISOString() === canonical ? milliseconds : null;
}

export function previewLocalCampaignTiming(draft: TimingDraft):
  | { status: "invalid"; errors: TimingErrors }
  | { status: "preview"; preview: LocalTimingPreview } {
  const errors: TimingErrors = {};
  const timestamps = {} as Record<TimingField, number>;
  for (const field of Object.keys(TIMING_FIELD_LABELS) as TimingField[]) {
    const timestamp = parseDraftUtcTimestamp(draft[field]);
    if (timestamp === null) errors[field] = "Enter a real UTC date as YYYY-MM-DDTHH:mm:ssZ or YYYY-MM-DDTHH:mm:ss.SSSZ.";
    else timestamps[field] = timestamp;
  }
  if (Object.keys(errors).length) return { status: "invalid", errors };
  if (timestamps.startsAt >= timestamps.signupClosesAt) {
    errors.signupClosesAt = "Signup must close strictly after the campaign starts.";
  }
  if (timestamps.signupClosesAt >= timestamps.completionClosesAt) {
    errors.completionClosesAt = "Shared completion must close strictly after signup closes.";
  }
  if (Object.keys(errors).length) return { status: "invalid", errors };
  return {
    status: "preview",
    preview: {
      startsAt: new Date(timestamps.startsAt).toISOString(),
      signupClosesAt: new Date(timestamps.signupClosesAt).toISOString(),
      completionClosesAt: new Date(timestamps.completionClosesAt).toISOString(),
      sharedGraceMilliseconds: timestamps.completionClosesAt - timestamps.signupClosesAt,
    },
  };
}

export function timingPlannerReducer(state: TimingPlannerState, action: TimingPlannerAction): TimingPlannerState {
  if (action.type === "edit") return { draft: { ...state.draft, [action.field]: action.value } };
  const result = previewLocalCampaignTiming(state.draft);
  return result.status === "invalid"
    ? { draft: state.draft, errors: result.errors }
    : { draft: state.draft, preview: result.preview };
}

export function formatSharedGrace(milliseconds: number): string {
  const units = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000], ["second", 1_000], ["millisecond", 1]] as const;
  let remainder = milliseconds;
  return units.flatMap(([label, size]) => {
    const count = Math.floor(remainder / size);
    remainder %= size;
    return count ? [`${count} ${label}${count === 1 ? "" : "s"}`] : [];
  }).join(", ");
}
