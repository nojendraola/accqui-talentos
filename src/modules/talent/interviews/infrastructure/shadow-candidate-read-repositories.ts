import "server-only";

import { isDeepStrictEqual } from "node:util";
import type { CandidateBookingPageRepository } from "../application/load-candidate-booking-page";
import type { CandidateCalendarRepository } from "../application/load-candidate-interview-calendar";
import type { CandidateInterviewReadOperation } from "./candidate-read-contract";

export type CandidateInterviewShadowStatus =
  | "MATCH"
  | "MISMATCH"
  | "SHADOW_UNAVAILABLE";

export type CandidateInterviewShadowEvent = Readonly<{
  domain: "CANDIDATE_INTERVIEW_READS";
  operation: CandidateInterviewReadOperation;
  status: CandidateInterviewShadowStatus;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
}>;

export type CandidateInterviewShadowObserver = (
  event: CandidateInterviewShadowEvent,
) => void;

function defaultObserver(event: CandidateInterviewShadowEvent): void {
  // Closed vocabulary only: no capability, candidate, URL, time or error data.
  console.info("[candidate-interview-shadow] parity", event);
}

function normalize(value: unknown): unknown {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/u.test(value)) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? value : new Date(time).toISOString();
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, normalize(nested)]),
    );
  }
  return value;
}

async function observe<Result>(
  operation: CandidateInterviewReadOperation,
  authoritative: () => Promise<Result>,
  shadow: () => Promise<Result>,
  observer: CandidateInterviewShadowObserver,
): Promise<Result> {
  const [source, target] = await Promise.allSettled([authoritative(), shadow()]);
  if (source.status === "rejected") throw source.reason;
  observer({
    domain: "CANDIDATE_INTERVIEW_READS",
    operation,
    status:
      target.status === "rejected"
        ? "SHADOW_UNAVAILABLE"
        : isDeepStrictEqual(normalize(source.value), normalize(target.value))
          ? "MATCH"
          : "MISMATCH",
    authoritativeProvider: "SUPABASE",
    shadowProvider: "CLOUD_SQL",
  });
  return source.value;
}

export class ShadowCandidateBookingPageRepository
implements CandidateBookingPageRepository {
  constructor(
    private readonly source: CandidateBookingPageRepository,
    private readonly target: CandidateBookingPageRepository,
    private readonly observer: CandidateInterviewShadowObserver = defaultObserver,
  ) {}

  findBookingPage(capability: string) {
    return observe(
      "BOOKING_PAGE",
      () => this.source.findBookingPage(capability),
      () => this.target.findBookingPage(capability),
      this.observer,
    );
  }
}

export class ShadowCandidateCalendarRepository
implements CandidateCalendarRepository {
  constructor(
    private readonly source: CandidateCalendarRepository,
    private readonly target: CandidateCalendarRepository,
    private readonly observer: CandidateInterviewShadowObserver = defaultObserver,
  ) {}

  findInterview(capability: string) {
    return observe(
      "CALENDAR",
      () => this.source.findInterview(capability),
      () => this.target.findInterview(capability),
      this.observer,
    );
  }
}
