import { describe, expect, it } from "vitest";
import {
  TIMING_FIELD_LABELS, formatSharedGrace, parseDraftUtcTimestamp, previewLocalCampaignTiming, timingPlannerReducer,
  type TimingDraft, type TimingField, type TimingPlannerState,
} from "@/app/admin/rewards/referral-rules/scheduling-contract";

const draft: TimingDraft = {
  startsAt: "2028-02-28T10:00:00Z",
  signupClosesAt: "2028-02-29T10:00:00Z",
  completionClosesAt: "2028-03-02T11:02:03.004Z",
};
const previewed = (): TimingPlannerState => timingPlannerReducer({ draft }, { type: "preview" });

describe("local web campaign timing validation (no enrollment or award execution)", () => {
  it.each([
    ["2028-02-29T10:00:00Z", "2028-02-29T10:00:00.000Z"],
    ["2000-02-29T00:00:00.001Z", "2000-02-29T00:00:00.001Z"],
    ["0001-01-01T00:00:00Z", "0001-01-01T00:00:00.000Z"],
    ["0099-12-31T23:59:59Z", "0099-12-31T23:59:59.000Z"],
    ["9999-12-31T23:59:59.999Z", "9999-12-31T23:59:59.999Z"],
    ["1970-01-01T00:00:00Z", "1970-01-01T00:00:00.000Z"],
  ])("accepts explicit real UTC %s without year or epoch coercion", (input, canonical) => {
    expect(parseDraftUtcTimestamp(input)).toBe(Date.parse(canonical));
  });
  it.each([
    "", " ", "2028-02-29", "2028-02-29T10:00", "2028-02-29T10:00:00", "2028-02-29T10:00:00+00:00",
    "2028-02-29T10:00:00+01:00", "2028-02-29T10:00:00-08:00", "2028-02-29t10:00:00z",
    "2028-02-29 10:00:00Z", " 2028-02-29T10:00:00Z", "2028-02-29T10:00:00Z ", "2028-02-29T10:00:00Z\n",
    "2028-2-29T10:00:00Z", "0000-01-01T00:00:00Z", "+010000-01-01T00:00:00Z", "2027-02-29T10:00:00Z",
    "1900-02-29T10:00:00Z", "2100-02-29T10:00:00Z", "2028-02-30T10:00:00Z", "2028-04-31T10:00:00Z",
    "2028-00-10T10:00:00Z", "2028-13-10T10:00:00Z", "2028-01-00T10:00:00Z", "2028-01-32T10:00:00Z",
    "2028-02-29T24:00:00Z", "2028-02-29T23:60:00Z", "2028-02-29T23:59:60Z", "2028-02-29T10:00:00.1Z",
    "2028-02-29T10:00:00.1234Z", "not a date",
  ])("rejects ambiguous, noncanonical or impossible UTC %j", input => {
    expect(parseDraftUtcTimestamp(input)).toBeNull();
  });
  it("has one common completion deadline and exact grace duration across leap day", () => {
    expect(previewLocalCampaignTiming(draft)).toEqual({ status: "preview", preview: {
      startsAt: "2028-02-28T10:00:00.000Z", signupClosesAt: "2028-02-29T10:00:00.000Z",
      completionClosesAt: draft.completionClosesAt, sharedGraceMilliseconds: 176_523_004,
    } });
    expect(formatSharedGrace(176_523_004)).toBe("2 days, 1 hour, 2 minutes, 3 seconds, 4 milliseconds");
  });
  it.each(Object.keys(TIMING_FIELD_LABELS) as TimingField[])("requires an explicit valid %s", field => {
    expect(previewLocalCampaignTiming({ ...draft, [field]: "" })).toMatchObject({ status: "invalid", errors: { [field]: expect.any(String) } });
    expect(previewLocalCampaignTiming({ ...draft, [field]: "2028-02-30T10:00:00Z" }).status).toBe("invalid");
  });
  it.each([
    { signupClosesAt: draft.startsAt },
    { signupClosesAt: "2028-02-28T09:59:59.999Z" },
    { completionClosesAt: draft.signupClosesAt },
    { completionClosesAt: "2028-02-29T09:59:59.999Z" },
    { startsAt: draft.completionClosesAt, completionClosesAt: draft.startsAt },
  ])("rejects equal or reversed boundaries %j", patch => {
    expect(previewLocalCampaignTiming({ ...draft, ...patch }).status).toBe("invalid");
  });
  it("allows exactly one millisecond between each ordered boundary without rounding grace to days", () => {
    expect(previewLocalCampaignTiming({ startsAt: "2028-02-29T10:00:00Z", signupClosesAt: "2028-02-29T10:00:00.001Z",
      completionClosesAt: "2028-02-29T10:00:00.002Z" })).toMatchObject({ status: "preview", preview: { sharedGraceMilliseconds: 1 } });
    expect(formatSharedGrace(1)).toBe("1 millisecond");
  });
  it("does not impose a clock-derived start or invent a duration limit", () => {
    expect(previewLocalCampaignTiming({ startsAt: "0001-01-01T00:00:00Z", signupClosesAt: "1970-01-01T00:00:00Z",
      completionClosesAt: "9999-12-31T23:59:59.999Z" }).status).toBe("preview");
  });
  it.each([1_000, 60_000, 3_600_000, 86_400_000])("formats exact whole-unit duration %i without a rounded-up grace period", milliseconds => {
    expect(formatSharedGrace(milliseconds)).toMatch(/^1 (second|minute|hour|day)$/);
  });
});

describe("local timing planner state", () => {
  it.each(Object.keys(TIMING_FIELD_LABELS) as TimingField[])("editing %s clears stale preview, even when reverted", field => {
    const initial = previewed();
    const edited = timingPlannerReducer(initial, { type: "edit", field, value: "" });
    expect(edited.preview).toBeUndefined();
    expect(initial.preview).toBeDefined();
    const reverted = timingPlannerReducer(edited, { type: "edit", field, value: draft[field] });
    expect(reverted.preview).toBeUndefined();
    expect(timingPlannerReducer(reverted, { type: "preview" }).preview).toEqual(initial.preview);
  });
  it("invalid preview replaces previous output; edits clear old validation errors", () => {
    const invalid = timingPlannerReducer({ ...previewed(), draft: { ...draft, signupClosesAt: draft.startsAt } }, { type: "preview" });
    expect(invalid.preview).toBeUndefined();
    expect(invalid.errors?.signupClosesAt).toContain("strictly after");
    expect(timingPlannerReducer(invalid, { type: "edit", field: "signupClosesAt", value: draft.signupClosesAt }))
      .toEqual({ draft });
  });
});
