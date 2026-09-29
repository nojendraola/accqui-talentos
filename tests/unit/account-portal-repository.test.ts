import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  PORTAL_APPLICATIONS_SQL,
  PORTAL_DATA_RIGHTS_SQL,
  PORTAL_DRAFT_ANSWERS_SQL,
  PORTAL_DRAFT_CV_COUNT_SQL,
  PORTAL_FEEDBACK_SQL,
  PORTAL_LATEST_INTERVIEW_SQL,
  PORTAL_PROFILE_SQL,
  CloudSqlAccountPortalReadRepository,
} from "@/lib/portal/cloud-sql";
import {
  PortalRepositoryError,
  type AccountPortalReadRepository,
  type PortalActor,
  type PortalFeedbackSnapshot,
  type PortalHomeSnapshot,
} from "@/lib/portal/contract";
import {
  accountPortalReadRepository,
  resolvePortalReadMode,
} from "@/lib/portal/selector";
import {
  ShadowAccountPortalReadRepository,
  type PortalShadowEvent,
} from "@/lib/portal/shadow";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";

const actor: PortalActor = {
  userId: "11111111-1111-4111-8111-111111111111",
};
const submittedId = "22222222-2222-4222-8222-222222222222";
const draftId = "33333333-3333-4333-8333-333333333333";
const interviewId = "44444444-4444-4444-8444-444444444444";

const home: PortalHomeSnapshot = {
  account: { fullName: "Candidate", email: "candidate@example.test", role: null },
  applications: [],
  latestInterview: null,
  draftProgress: null,
};

const feedback: PortalFeedbackSnapshot = {
  account: home.account,
  reports: [],
};

function repository(
  overrides: Partial<AccountPortalReadRepository> = {},
): AccountPortalReadRepository {
  return {
    async getOwnProfile() { return home.account; },
    async getHome() { return home; },
    async getFeedback() { return feedback; },
    async getDataRights() {
      return {
        account: home.account,
        applicantName: null,
        deletionRequestedAt: null,
        exportRequestedAt: null,
      };
    },
    ...overrides,
  };
}

function platform(
  run: (text: string, values: readonly unknown[]) => unknown[],
  identities: unknown[],
): PlatformRepository {
  return {
    async withActor(identity, operation) {
      identities.push(identity);
      const session: PlatformRepositorySession = {
        actorId: actor.userId as PlatformRepositorySession["actorId"],
        async query<Row>(text: string, values: readonly unknown[]) {
          return { rows: run(text, values) as Row[] };
        },
      };
      return operation(session);
    },
  };
}

describe("account portal repository selection", () => {
  const base = {
    ACCQUI_PORTAL_READ_MODE: "shadow",
    ACCQUI_PORTAL_CLOUDSQL_SHADOW_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  };

  it("defaults to Supabase and has no Cloud SQL authority mode", () => {
    expect(resolvePortalReadMode({})).toBe("supabase");
    expect(() => resolvePortalReadMode({ ACCQUI_PORTAL_READ_MODE: "cloud-sql" }))
      .toThrowError(expect.objectContaining({
        code: "PORTAL_SHADOW_CONFIGURATION_INVALID",
      } satisfies Partial<PortalRepositoryError>));
  });

  it("allows only the exact staging project, instance, database and user", () => {
    expect(resolvePortalReadMode({
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    })).toBe("shadow");
  });

  it("requires separate explicit production shadow approval", () => {
    const production = {
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    expect(() => resolvePortalReadMode(production)).toThrowError();
    expect(resolvePortalReadMode({
      ...production,
      ACCQUI_PORTAL_PRODUCTION_SHADOW_READS_APPROVED: "true",
    })).toBe("shadow");
  });

  it("refuses shadow mode when any Cloud SQL write flag is enabled", () => {
    expect(() => resolvePortalReadMode({
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam",
      ACCQUI_PORTAL_CLOUDSQL_WRITES_ENABLED: "true",
    })).toThrowError(expect.objectContaining({
      code: "PORTAL_SHADOW_CONFIGURATION_INVALID",
    }));
  });

  it("does not construct Cloud SQL in the default mode", () => {
    const source = repository();
    const cloudSql = vi.fn(() => repository());
    expect(accountPortalReadRepository({
      environment: {},
      factories: { supabase: () => source, cloudSql },
    })).toBe(source);
    expect(cloudSql).not.toHaveBeenCalled();
  });
});

describe("CloudSqlAccountPortalReadRepository", () => {
  it("runs the home snapshot under the exact actor and parameterises dependent ids", async () => {
    const identities: unknown[] = [];
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const repo = new CloudSqlAccountPortalReadRepository(platform((text, values) => {
      calls.push({ text, values });
      if (text === PORTAL_PROFILE_SQL) {
        return [{ full_name: "Candidate", email: "candidate@example.test", role: "applicant" }];
      }
      if (text === PORTAL_APPLICATIONS_SQL) {
        return [
          {
            id: submittedId,
            full_name: "Candidate",
            role_interests: ["Engineering"],
            status: "interview_booked",
            submitted_at: new Date("2026-09-18T10:00:00.000Z"),
            created_at: new Date("2026-09-18T09:00:00.000Z"),
            draft: false,
            email_verified_at: new Date("2026-09-18T08:00:00.000Z"),
            updated_at: new Date("2026-09-18T10:00:00.000Z"),
          },
          {
            id: draftId,
            full_name: "Candidate",
            role_interests: ["Operations"],
            status: "new",
            submitted_at: null,
            created_at: new Date("2026-09-17T09:00:00.000Z"),
            draft: true,
            email_verified_at: null,
            updated_at: new Date("2026-09-18T11:00:00.000Z"),
          },
        ];
      }
      if (text === PORTAL_LATEST_INTERVIEW_SQL) {
        expect(values).toEqual([submittedId]);
        return [{
          id: interviewId,
          scheduled_at: new Date("2026-09-20T09:00:00.000Z"),
          meeting_url: "https://meet.example.test/interview",
          duration_minutes: 30,
        }];
      }
      if (text === PORTAL_DRAFT_ANSWERS_SQL) {
        expect(values).toEqual([draftId]);
        return [
          { step: 2, updated_at: new Date("2026-09-18T10:30:00.000Z") },
          { step: 4, updated_at: new Date("2026-09-18T11:30:00.000Z") },
        ];
      }
      if (text === PORTAL_DRAFT_CV_COUNT_SQL) {
        expect(values).toEqual([draftId]);
        return [{ cv_count: 1 }];
      }
      throw new Error("unexpected query");
    }, identities));

    await expect(repo.getHome(actor)).resolves.toMatchObject({
      account: { email: "candidate@example.test", role: null },
      latestInterview: { id: interviewId, durationMinutes: 30 },
      draftProgress: {
        applicantId: draftId,
        furthestStep: 4,
        answersFilled: 2,
        cvUploaded: true,
        lastSavedAt: "2026-09-18T11:30:00.000Z",
      },
    });
    expect(identities).toEqual([{ userId: actor.userId }]);
    expect(calls.map((call) => call.text)).toEqual([
      PORTAL_PROFILE_SQL,
      PORTAL_APPLICATIONS_SQL,
      PORTAL_LATEST_INTERVIEW_SQL,
      PORTAL_DRAFT_ANSWERS_SQL,
      PORTAL_DRAFT_CV_COUNT_SQL,
    ]);
    expect(calls[0]?.values).toEqual([]);
    expect(PORTAL_APPLICATIONS_SQL).not.toContain(actor.userId);
  });

  it("returns only candidate-safe sent feedback fields", async () => {
    const identities: unknown[] = [];
    const repo = new CloudSqlAccountPortalReadRepository(platform((text) => {
      if (text === PORTAL_PROFILE_SQL) return [];
      if (text === PORTAL_FEEDBACK_SQL) {
        return [{
          id: interviewId,
          role_applied_for: "Engineering",
          thank_you_message: "Thank you",
          what_went_well: ["Clear examples"],
          strengths: "Ownership",
          improvement_areas: null,
          role_specific_feedback: null,
          communication_feedback: null,
          suggested_next_steps: [],
          recommended_learning_areas: [],
          recommended_resources: [],
          future_fit_note: null,
          encouragement: "Keep going",
          sent_at: new Date("2026-09-18T12:00:00.000Z"),
          feedback_summary: "must not be mapped",
        }];
      }
      throw new Error("unexpected query");
    }, identities));

    const result = await repo.getFeedback(actor);
    expect(result.reports[0]).toEqual({
      id: interviewId,
      role_applied_for: "Engineering",
      thank_you_message: "Thank you",
      what_went_well: ["Clear examples"],
      strengths: ["Ownership"],
      improvement_areas: [],
      role_specific_feedback: null,
      communication_feedback: null,
      suggested_next_steps: [],
      recommended_learning_areas: [],
      recommended_resources: [],
      future_fit_note: null,
      encouragement: "Keep going",
      sent_at: "2026-09-18T12:00:00.000Z",
    });
    expect(result.reports[0]).not.toHaveProperty("feedback_summary");
  });

  it("rejects invalid actor ids before opening a transaction", async () => {
    const withActor = vi.fn();
    const repo = new CloudSqlAccountPortalReadRepository({ withActor });
    await expect(repo.getOwnProfile({ userId: "not-a-uuid" })).rejects.toMatchObject({
      code: "PORTAL_ACTOR_INVALID",
    });
    expect(withActor).not.toHaveBeenCalled();
  });
});

describe("ShadowAccountPortalReadRepository", () => {
  it("returns Supabase and emits status-only mismatch telemetry", async () => {
    const events: PortalShadowEvent[] = [];
    const source = repository();
    const shadow = repository({
      async getHome() { return { ...home, account: null }; },
    });
    const repo = new ShadowAccountPortalReadRepository(
      source,
      shadow,
      (event) => events.push(event),
    );

    await expect(repo.getHome(actor)).resolves.toBe(home);
    expect(events).toEqual([{
      domain: "ACCOUNT_PORTAL_READS",
      operation: "portal_home",
      status: "MISMATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    }]);
    expect(JSON.stringify(events)).not.toContain(actor.userId);
    expect(JSON.stringify(events)).not.toContain("candidate@example.test");
  });

  it("contains target errors without changing the authoritative result", async () => {
    const events: PortalShadowEvent[] = [];
    const repo = new ShadowAccountPortalReadRepository(
      repository(),
      repository({ async getDataRights() { throw new Error("private provider detail"); } }),
      (event) => events.push(event),
    );
    await expect(repo.getDataRights(actor)).resolves.toMatchObject({ account: home.account });
    expect(events[0]?.status).toBe("SHADOW_UNAVAILABLE");
    expect(JSON.stringify(events)).not.toContain("private provider detail");
  });
});

describe("exact-UID source boundary", () => {
  it("contains no email fallback in the Supabase read adapter", () => {
    const source = readFileSync(
      new URL("../../src/lib/portal/supabase.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('.eq("user_id", userId)');
    expect(source).not.toContain('.eq("email"');
    expect(source).not.toContain(".or(");
  });

  it("keeps the selected portal pages behind the repository", () => {
    for (const path of [
      "../../src/app/portal/page.tsx",
      "../../src/app/portal/feedback/page.tsx",
      "../../src/app/portal/settings/page.tsx",
      "../../src/app/portal/data/page.tsx",
      "../../src/app/admin/settings/page.tsx",
      "../../src/app/admin/team/page.tsx",
    ]) {
      const page = readFileSync(new URL(path, import.meta.url), "utf8");
      expect(page).toMatch(/accountPortalReadRepository|getOwnProfile/u);
      expect(page).not.toContain("@/lib/supabase/");
    }
  });

  it("keeps the Rewards layout out of the Careers profile repository", () => {
    const page = readFileSync(
      new URL("../../src/app/app/layout.tsx", import.meta.url),
      "utf8",
    );
    expect(page).toContain("getRewardsMemberProfile");
    expect(page).not.toMatch(/accountPortalReadRepository|getOwnProfile/u);
    expect(page).not.toContain("@/lib/supabase/");
  });

  it("contains no write SQL in the Cloud SQL adapter", () => {
    const source = readFileSync(
      new URL("../../src/lib/portal/cloud-sql.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/\b(?:insert|update|delete|merge|truncate)\b\s+(?:into|from|public\.)/iu);
    expect(source).not.toContain("save(");
    expect(source).not.toContain("write(");
    expect(PORTAL_DATA_RIGHTS_SQL).toContain("app_identity.current_user_id()");
  });
});
