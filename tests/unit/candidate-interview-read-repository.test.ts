import { describe, expect, it, vi } from "vitest";
import type {
  CandidateBookingPageData,
  CandidateBookingPageRepository,
} from "@/modules/talent/interviews/application/load-candidate-booking-page";
import type {
  CandidateCalendarInterviewSnapshot,
  CandidateCalendarRepository,
} from "@/modules/talent/interviews/application/load-candidate-interview-calendar";
import {
  CANDIDATE_READ_ASSERT_ROLE_SQL,
  CANDIDATE_READ_BEGIN_SQL,
  CANDIDATE_READ_CHECK_CLEARED_SQL,
  CANDIDATE_READ_COMMIT_SQL,
  CANDIDATE_READ_LIMITS_SQL,
  CANDIDATE_READ_ROLLBACK_SQL,
  CANDIDATE_READ_SET_CAPABILITY_SQL,
  CANDIDATE_READ_VERIFY_CAPABILITY_SQL,
  CloudSqlCandidateCapabilityContext,
  type CandidateCapabilityClient,
  type CandidateCapabilityContext,
} from "@/modules/talent/interviews/infrastructure/candidate-capability-context";
import {
  CandidateInterviewReadError,
} from "@/modules/talent/interviews/infrastructure/candidate-read-contract";
import {
  candidateBookingPageReadRepository,
  resolveCandidateInterviewReadMode,
} from "@/modules/talent/interviews/infrastructure/candidate-read-selector";
import {
  CANDIDATE_BOOKING_PAGE_SQL,
  CANDIDATE_CALENDAR_SQL,
  CloudSqlCandidateBookingPageRepository,
  CloudSqlCandidateCalendarRepository,
} from "@/modules/talent/interviews/infrastructure/cloud-sql-candidate-read-repositories";
import {
  ShadowCandidateBookingPageRepository,
  type CandidateInterviewShadowEvent,
} from "@/modules/talent/interviews/infrastructure/shadow-candidate-read-repositories";

const capability = "123e4567-e89b-42d3-a456-426614174000";

const bookingPage: CandidateBookingPageData = {
  interview: {
    scheduledAt: "2026-09-20T09:00:00.000Z",
    meetingUrl: "https://meet.example.test/candidate",
    durationMinutes: 30,
    applicantId: "22222222-2222-4222-8222-222222222222",
    offeredSlots: [],
    recordingConsent: false,
    transcriptConsent: false,
    feedbackProcessingConsent: false,
  },
  applicant: { fullName: "Candidate", roleInterests: ["engineering"] },
};

function pageRepository(
  result: CandidateBookingPageData | null = bookingPage,
): CandidateBookingPageRepository {
  return { findBookingPage: vi.fn(async () => result) };
}

function calendarRepository(
  result: CandidateCalendarInterviewSnapshot | null = null,
): CandidateCalendarRepository {
  return { findInterview: vi.fn(async () => result) };
}

describe("candidate interview read selection", () => {
  const base = {
    ACCQUI_INTERVIEW_READ_MODE: "shadow",
    ACCQUI_INTERVIEW_CLOUDSQL_SHADOW_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  };

  it("defaults to Supabase and has no Cloud SQL authority mode", () => {
    expect(resolveCandidateInterviewReadMode({})).toBe("supabase");
    expect(() => resolveCandidateInterviewReadMode({
      ACCQUI_INTERVIEW_READ_MODE: "cloud-sql",
    })).toThrowError(expect.objectContaining({
      code: "CANDIDATE_READ_CONFIGURATION_INVALID",
    } satisfies Partial<CandidateInterviewReadError>));
  });

  it("requires the exact staging target and refuses any write enablement", () => {
    const staging = {
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    };
    expect(resolveCandidateInterviewReadMode(staging)).toBe("shadow");
    expect(() => resolveCandidateInterviewReadMode({
      ...staging,
      ACCQUI_INTERVIEW_CLOUDSQL_WRITES_ENABLED: "true",
    })).toThrowError();
    expect(() => resolveCandidateInterviewReadMode({
      ...staging,
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:another-instance",
    })).toThrowError();
  });

  it("requires a separate exact production approval", () => {
    const production = {
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    expect(() => resolveCandidateInterviewReadMode(production)).toThrowError();
    expect(resolveCandidateInterviewReadMode({
      ...production,
      ACCQUI_INTERVIEW_PRODUCTION_SHADOW_READS_APPROVED: "true",
    })).toBe("shadow");
  });

  it("does not construct a Cloud SQL repository in the default mode", () => {
    const source = pageRepository();
    const cloudSqlBooking = vi.fn(() => pageRepository());
    const result = candidateBookingPageReadRepository({
      environment: {},
      factories: {
        supabaseBooking: () => source,
        cloudSqlBooking,
        supabaseCalendar: () => calendarRepository(),
        cloudSqlCalendar: () => calendarRepository(),
      },
    });
    expect(result).toBe(source);
    expect(cloudSqlBooking).not.toHaveBeenCalled();
  });
});

describe("candidate capability transaction", () => {
  it("installs and verifies only the canonical capability in a read-only transaction", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    let installed: string | null = null;
    const release = vi.fn();
    const client: CandidateCapabilityClient = {
      async query<Row>(text: string, values: readonly unknown[]) {
        calls.push({ text, values });
        if (text === CANDIDATE_READ_ASSERT_ROLE_SQL) {
          return { rows: [{
            role_name: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
            role_is_safe: true,
          }] as Row[] };
        }
        if (text === CANDIDATE_READ_SET_CAPABILITY_SQL) {
          installed = String(values[0]);
          return { rows: [] as Row[] };
        }
        if (text === CANDIDATE_READ_VERIFY_CAPABILITY_SQL) {
          return { rows: [{ capability: installed }] as Row[] };
        }
        if (text === CANDIDATE_READ_CHECK_CLEARED_SQL) {
          return { rows: [{ capability: null }] as Row[] };
        }
        return { rows: [] as Row[] };
      },
      release,
    };
    const context = new CloudSqlCandidateCapabilityContext({
      async connect() { return client; },
    });

    await expect(context.withCapability(capability.toUpperCase(), async () => "ok"))
      .resolves.toBe("ok");
    expect(calls.map((call) => call.text)).toEqual([
      CANDIDATE_READ_BEGIN_SQL,
      CANDIDATE_READ_LIMITS_SQL,
      CANDIDATE_READ_ASSERT_ROLE_SQL,
      CANDIDATE_READ_SET_CAPABILITY_SQL,
      CANDIDATE_READ_VERIFY_CAPABILITY_SQL,
      CANDIDATE_READ_COMMIT_SQL,
      CANDIDATE_READ_CHECK_CLEARED_SQL,
    ]);
    expect(calls.find((call) => call.text === CANDIDATE_READ_SET_CAPABILITY_SQL)?.values)
      .toEqual([capability]);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it("rolls back a failed read and never includes the capability in the public error", async () => {
    const calls: string[] = [];
    const client: CandidateCapabilityClient = {
      async query<Row>(text: string, values: readonly unknown[]) {
        calls.push(text);
        if (text === CANDIDATE_READ_ASSERT_ROLE_SQL) {
          return { rows: [{ role_name: "runtime", role_is_safe: true }] as Row[] };
        }
        if (text === CANDIDATE_READ_VERIFY_CAPABILITY_SQL) {
          return { rows: [{ capability: String(values[0] ?? capability) }] as Row[] };
        }
        return { rows: [] as Row[] };
      },
      release: vi.fn(),
    };
    const context = new CloudSqlCandidateCapabilityContext({
      async connect() { return client; },
    });
    await expect(context.withCapability(capability, async () => {
      throw new Error("private target detail");
    })).rejects.toMatchObject({ code: "CANDIDATE_READ_TRANSACTION_FAILED" });
    expect(calls).toContain(CANDIDATE_READ_ROLLBACK_SQL);
    await expect(context.withCapability("invalid", async () => undefined))
      .rejects.not.toThrow(capability);
  });
});

describe("Cloud SQL candidate read repositories", () => {
  it("derives the booking page candidate in one capability-bound query", async () => {
    const tokens: string[] = [];
    const context: CandidateCapabilityContext = {
      async withCapability(token, operation) {
        tokens.push(token);
        return operation({
          async query<Row>(text: string, values: readonly unknown[]) {
            expect(text).toBe(CANDIDATE_BOOKING_PAGE_SQL);
            expect(values).toEqual([]);
            return { rows: [{
              scheduled_at: new Date("2026-09-20T09:00:00.000Z"),
              meeting_url: "https://meet.example.test/candidate",
              duration_minutes: 30,
              applicant_id: bookingPage.interview.applicantId,
              offered_slots: [],
              interview_recording_consent: false,
              interview_transcript_consent: false,
              feedback_processing_consent: false,
              full_name: "Candidate",
              role_interests: ["engineering"],
            }] as Row[] };
          },
        });
      },
    };
    const repository = new CloudSqlCandidateBookingPageRepository(context);
    await expect(repository.findBookingPage(capability)).resolves.toEqual(bookingPage);
    expect(tokens).toEqual([capability]);
    expect(CANDIDATE_BOOKING_PAGE_SQL).not.toContain("email");
    expect(CANDIDATE_BOOKING_PAGE_SQL).not.toContain("notes");
  });

  it("returns only the minimal calendar fields", async () => {
    const context: CandidateCapabilityContext = {
      async withCapability(_token, operation) {
        return operation({
          async query<Row>(text: string) {
            expect(text).toBe(CANDIDATE_CALENDAR_SQL);
            return { rows: [{
              scheduled_at: new Date("2026-09-20T09:00:00.000Z"),
              duration_minutes: 45,
              meeting_url: null,
            }] as Row[] };
          },
        });
      },
    };
    const repository = new CloudSqlCandidateCalendarRepository(context);
    await expect(repository.findInterview(capability)).resolves.toEqual({
      scheduledAt: "2026-09-20T09:00:00.000Z",
      durationMinutes: 45,
      meetingUrl: null,
    });
  });
});

describe("candidate read shadow", () => {
  it("always returns Supabase and emits only a closed status event", async () => {
    const events: CandidateInterviewShadowEvent[] = [];
    const source = pageRepository();
    const target = pageRepository({ ...bookingPage, applicant: null });
    const repository = new ShadowCandidateBookingPageRepository(
      source,
      target,
      (event) => events.push(event),
    );
    await expect(repository.findBookingPage(capability)).resolves.toBe(bookingPage);
    expect(events).toEqual([{
      domain: "CANDIDATE_INTERVIEW_READS",
      operation: "BOOKING_PAGE",
      status: "MISMATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    }]);
    expect(JSON.stringify(events)).not.toContain(capability);
    expect(JSON.stringify(events)).not.toContain("Candidate");
    expect(JSON.stringify(events)).not.toContain("meet.example");
  });

  it("contains target failures without changing the Supabase result", async () => {
    const events: CandidateInterviewShadowEvent[] = [];
    const target: CandidateBookingPageRepository = {
      async findBookingPage() { throw new Error("target detail"); },
    };
    const repository = new ShadowCandidateBookingPageRepository(
      pageRepository(),
      target,
      (event) => events.push(event),
    );
    await expect(repository.findBookingPage(capability)).resolves.toBe(bookingPage);
    expect(events[0]?.status).toBe("SHADOW_UNAVAILABLE");
  });
});
