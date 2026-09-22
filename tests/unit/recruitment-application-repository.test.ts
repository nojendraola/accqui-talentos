import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  CLOUD_SQL_RECRUITMENT_CANDIDATE_STATUS,
  CLOUD_SQL_RECRUITMENT_DRAFT_ANSWERS,
  CLOUD_SQL_RECRUITMENT_DRAFT_GUARD,
  CLOUD_SQL_RECRUITMENT_DRAFT_SNAPSHOT,
  CLOUD_SQL_RECRUITMENT_FIND_BY_EMAIL,
  CLOUD_SQL_RECRUITMENT_SUBMISSION,
  CloudSqlCandidateApplicationStatusRepository,
  CloudSqlPublicRecruitmentReadRepository,
  RecruitmentRepositoryError,
  ShadowCandidateApplicationStatusRepository,
  ShadowPublicRecruitmentReadRepository,
  normalizeRecruitmentEmail,
  resolveRecruitmentReadMode,
  type CandidateApplicationStatus,
  type CandidateApplicationStatusRepository,
  type PublicRecruitmentReadRepository,
  type RecruitmentShadowOperation,
  type RecruitmentShadowStatus,
} from "@/lib/recruitment/application-repository";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";

const applicantId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";

function executor(
  run: (text: string, values: readonly unknown[]) => unknown[],
): PlatformSqlExecutor {
  return {
    async query<Row>(text: string, values: readonly unknown[]) {
      return { rows: run(text, values) as Row[] };
    },
  };
}

function publicRepository(
  overrides: Partial<PublicRecruitmentReadRepository> = {},
): PublicRecruitmentReadRepository {
  return {
    async findByEmail() { return []; },
    async getDraftGuard() { return null; },
    async getDraftAnswers() { return {}; },
    async getDraft() { return null; },
    async getSubmission() { return null; },
    async findLatestDraftForCandidate() { return null; },
    ...overrides,
  };
}

const candidateStatus: CandidateApplicationStatus = {
  id: applicantId,
  full_name: "Candidate",
  email: "candidate@example.test",
  role_interests: ["Engineering"],
  status: "new",
  submitted_at: "2026-09-18T12:00:00.000Z",
  created_at: "2026-09-18T11:00:00.000Z",
  draft: false,
  email_verified_at: "2026-09-18T10:00:00.000Z",
  updated_at: "2026-09-18T12:00:00.000Z",
};

describe("recruitment input and mode boundary", () => {
  it("normalises an accepted email once", () => {
    expect(normalizeRecruitmentEmail("  Candidate@Example.Test ")).toBe(
      "candidate@example.test",
    );
  });

  it.each(["", "not-an-email", "a@b", `${"a".repeat(250)}@x.test`])(
    "rejects malformed email %j",
    (email) => expect(normalizeRecruitmentEmail(email)).toBeNull(),
  );

  it("defaults to Supabase", () => {
    expect(resolveRecruitmentReadMode({})).toBe("supabase");
  });

  it.each([
    {
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    },
    {
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    },
  ])("permits shadow only for an exact runtime boundary", (runtime) => {
    expect(resolveRecruitmentReadMode({
      ACCQUI_RECRUITMENT_READ_MODE: "shadow",
      ACCQUI_RECRUITMENT_CLOUDSQL_SHADOW_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
      ...runtime,
    })).toBe("shadow");
  });

  it.each([
    { ACCQUI_RECRUITMENT_READ_MODE: "cloud-sql" },
    { ACCQUI_RECRUITMENT_READ_MODE: "shadow" },
    {
      ACCQUI_RECRUITMENT_READ_MODE: "shadow",
      ACCQUI_RECRUITMENT_CLOUDSQL_SHADOW_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "wrong-project",
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    },
  ])("refuses unapproved authority or shadow configuration", (environment) => {
    expect(() => resolveRecruitmentReadMode(environment)).toThrowError(
      expect.objectContaining({
        code: "RECRUITMENT_SHADOW_CONFIGURATION_INVALID",
      } satisfies Partial<RecruitmentRepositoryError>),
    );
  });
});

describe("CloudSqlPublicRecruitmentReadRepository", () => {
  it("binds email as a parameter and returns only bounded match fields", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const repository = new CloudSqlPublicRecruitmentReadRepository(
      executor((text, values) => {
        calls.push({ text, values });
        return [{ id: applicantId, draft: true, updated_at: "2026-09-18T12:00:00Z" }];
      }),
    );

    await expect(repository.findByEmail("Candidate@Example.Test")).resolves.toEqual([
      { id: applicantId, draft: true, updated_at: "2026-09-18T12:00:00Z" },
    ]);
    expect(calls).toEqual([{
      text: CLOUD_SQL_RECRUITMENT_FIND_BY_EMAIL,
      values: ["candidate@example.test"],
    }]);
    expect(CLOUD_SQL_RECRUITMENT_FIND_BY_EMAIL).not.toContain(
      "candidate@example.test",
    );
  });

  it("fails closed when a unique draft guard returns multiple rows", async () => {
    const repository = new CloudSqlPublicRecruitmentReadRepository(
      executor((text, values) => {
        expect(text).toBe(CLOUD_SQL_RECRUITMENT_DRAFT_GUARD);
        expect(values).toEqual([applicantId]);
        return [
          { id: applicantId, draft: true, email: "one@example.test" },
          { id: applicantId, draft: true, email: "two@example.test" },
        ];
      }),
    );

    await expect(repository.getDraftGuard(applicantId)).rejects.toMatchObject({
      code: "RECRUITMENT_TARGET_RESPONSE_INVALID",
    });
  });

  it("reads a draft and its answers through two parameterised functions", async () => {
    const calls: string[] = [];
    const repository = new CloudSqlPublicRecruitmentReadRepository(
      executor((text) => {
        calls.push(text);
        if (text === CLOUD_SQL_RECRUITMENT_DRAFT_SNAPSHOT) {
          return [{
            full_name: "Candidate",
            email: "candidate@example.test",
            phone: null,
            country: "GB",
            state: null,
            city: "London",
            university: null,
            role_interests: ["Engineering"],
            role_other: null,
            linkedin_url: null,
            portfolio_url: null,
            github_url: null,
            twitter_url: null,
            availability: "Immediately",
            email_verified_at: null,
            draft: true,
          }];
        }
        if (text === CLOUD_SQL_RECRUITMENT_DRAFT_ANSWERS) {
          return [{ question_key: "motivation", answer: "Build useful things" }];
        }
        throw new Error("unexpected query");
      }),
    );

    await expect(repository.getDraft(applicantId)).resolves.toMatchObject({
      basics: { full_name: "Candidate", role_interests: ["Engineering"] },
      answers: { motivation: "Build useful things" },
    });
    expect(calls).toEqual([
      CLOUD_SQL_RECRUITMENT_DRAFT_SNAPSHOT,
      CLOUD_SQL_RECRUITMENT_DRAFT_ANSWERS,
    ]);
  });

  it("flattens the submission snapshot without exposing provider rows", async () => {
    const repository = new CloudSqlPublicRecruitmentReadRepository(
      executor((text, values) => {
        expect(text).toBe(CLOUD_SQL_RECRUITMENT_SUBMISSION);
        expect(values).toEqual([applicantId]);
        return [
          {
            id: applicantId,
            email: "candidate@example.test",
            full_name: "Candidate",
            draft: true,
            question_key: "gdpr_agreed",
            answer: "yes",
          },
          {
            id: applicantId,
            email: "candidate@example.test",
            full_name: "Candidate",
            draft: true,
            question_key: "motivation",
            answer: null,
          },
        ];
      }),
    );

    await expect(repository.getSubmission(applicantId)).resolves.toEqual({
      applicant: {
        id: applicantId,
        email: "candidate@example.test",
        full_name: "Candidate",
        draft: true,
      },
      answers: { gdpr_agreed: "yes", motivation: "" },
    });
  });

  it("rejects inconsistent repeated application data", async () => {
    const repository = new CloudSqlPublicRecruitmentReadRepository(
      executor(() => [
        {
          id: applicantId,
          email: "candidate@example.test",
          full_name: "Candidate",
          draft: true,
          question_key: "one",
          answer: "1",
        },
        {
          id: applicantId,
          email: "changed@example.test",
          full_name: "Candidate",
          draft: true,
          question_key: "two",
          answer: "2",
        },
      ]),
    );

    await expect(repository.getSubmission(applicantId)).rejects.toMatchObject({
      code: "RECRUITMENT_TARGET_RESPONSE_INVALID",
    });
  });

  it("rejects invalid applicant identifiers before querying", async () => {
    const query = vi.fn();
    const repository = new CloudSqlPublicRecruitmentReadRepository({ query });

    await expect(repository.getDraftGuard("not-a-uuid")).rejects.toMatchObject({
      code: "RECRUITMENT_INPUT_INVALID",
    });
    expect(query).not.toHaveBeenCalled();
  });
});

describe("shadow observation", () => {
  it("returns the Supabase result even when Cloud SQL differs", async () => {
    const reports: Array<[RecruitmentShadowOperation, RecruitmentShadowStatus]> = [];
    const authoritative = publicRepository({
      async getDraftGuard() {
        return { id: applicantId, draft: true, email: "candidate@example.test" };
      },
    });
    const target = publicRepository({
      async getDraftGuard() { return null; },
    });
    const repository = new ShadowPublicRecruitmentReadRepository(
      authoritative,
      target,
      (operation, status) => reports.push([operation, status]),
    );

    await expect(repository.getDraftGuard(applicantId)).resolves.toEqual({
      id: applicantId,
      draft: true,
      email: "candidate@example.test",
    });
    await vi.waitFor(() => expect(reports).toEqual([["draft_guard", "mismatch"]]));
  });

  it("contains target failures and reports no candidate data", async () => {
    const reports: Array<[RecruitmentShadowOperation, RecruitmentShadowStatus]> = [];
    const repository = new ShadowPublicRecruitmentReadRepository(
      publicRepository({ async getDraftAnswers() { return { secret: "answer" }; } }),
      publicRepository({ async getDraftAnswers() { throw new Error("provider detail"); } }),
      (operation, status) => reports.push([operation, status]),
    );

    await expect(repository.getDraftAnswers(applicantId)).resolves.toEqual({
      secret: "answer",
    });
    await vi.waitFor(() => expect(reports).toEqual([["draft_answers", "unavailable"]]));
    expect(JSON.stringify(reports)).not.toContain("provider detail");
    expect(JSON.stringify(reports)).not.toContain('"secret"');
    expect(JSON.stringify(reports)).not.toContain(applicantId);
  });

  it("does not start a target read when the authoritative read fails", async () => {
    const target = vi.fn();
    const repository = new ShadowPublicRecruitmentReadRepository(
      publicRepository({ async findByEmail() { throw new Error("source failed"); } }),
      publicRepository({ async findByEmail() { target(); return []; } }),
    );

    await expect(repository.findByEmail("candidate@example.test")).rejects.toThrow(
      "source failed",
    );
    expect(target).not.toHaveBeenCalled();
  });

  it("keeps signed-in draft lookup on Supabase until actor context is wired", async () => {
    const target = vi.fn();
    const repository = new ShadowPublicRecruitmentReadRepository(
      publicRepository({ async findLatestDraftForCandidate() { return applicantId; } }),
      publicRepository({
        async findLatestDraftForCandidate() { target(); return null; },
      }),
    );

    await expect(repository.findLatestDraftForCandidate({
      userId: actorId,
      email: "candidate@example.test",
    })).resolves.toBe(applicantId);
    expect(target).not.toHaveBeenCalled();
  });
});

describe("actor-scoped candidate status", () => {
  it("installs the verified UID and sends no caller-selected ownership input", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const identities: string[] = [];
    const platform: PlatformRepository = {
      async withActor(identity, operation) {
        identities.push(identity.userId);
        const session = {
          actorId: identity.userId,
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            return { rows: [candidateStatus as Row] };
          },
        } as unknown as PlatformRepositorySession;
        return operation(session);
      },
    };
    const repository = new CloudSqlCandidateApplicationStatusRepository(platform);

    await expect(repository.listForCandidate({
      userId: actorId,
      email: "Candidate@Example.Test",
    })).resolves.toEqual([candidateStatus]);
    expect(identities).toEqual([actorId]);
    expect(calls).toEqual([{
      text: CLOUD_SQL_RECRUITMENT_CANDIDATE_STATUS,
      values: [],
    }]);
  });

  it("rejects an unknown status from the target", async () => {
    const platform: PlatformRepository = {
      async withActor(identity, operation) {
        return operation({
          actorId: identity.userId,
          async query<Row>() {
            return { rows: [{ ...candidateStatus, status: "invented" } as Row] };
          },
        } as unknown as PlatformRepositorySession);
      },
    };

    await expect(
      new CloudSqlCandidateApplicationStatusRepository(platform)
        .listForCandidate({ userId: actorId, email: null }),
    ).rejects.toMatchObject({ code: "RECRUITMENT_TARGET_RESPONSE_INVALID" });
  });

  it("returns Supabase status when the actor-scoped target differs", async () => {
    const reports: Array<[RecruitmentShadowOperation, RecruitmentShadowStatus]> = [];
    const source: CandidateApplicationStatusRepository = {
      async listForCandidate() { return [candidateStatus]; },
    };
    const target: CandidateApplicationStatusRepository = {
      async listForCandidate() { return []; },
    };
    const repository = new ShadowCandidateApplicationStatusRepository(
      source,
      target,
      (operation, status) => reports.push([operation, status]),
    );

    await expect(repository.listForCandidate({
      userId: actorId,
      email: "candidate@example.test",
    })).resolves.toEqual([candidateStatus]);
    await vi.waitFor(() => expect(reports).toEqual([["candidate_status", "mismatch"]]));
  });
});

describe("recruitment SQL contract", () => {
  const migration = readFileSync(
    new URL(
      "../../infra/gcp/sql/recruitment/001_recruitment_read_shadow.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const acceptance = readFileSync(
    new URL(
      "../../infra/gcp/sql/recruitment/002_recruitment_read_acceptance.sql",
      import.meta.url,
    ),
    "utf8",
  );

  it("uses execute-only security-definer functions with fixed search paths", () => {
    expect(migration.match(/SECURITY DEFINER/gu)).toHaveLength(6);
    expect(migration.match(/SET search_path = ''/gu)).toHaveLength(6);
    expect(migration.match(/REVOKE ALL ON FUNCTION/gu)).toHaveLength(6);
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION");
  });

  it("resolves the verified candidate actor and has no email fallback", () => {
    expect(migration).toContain(
      "verified_actor_id uuid := app_identity.current_user_id();",
    );
    expect(migration).toContain("applicant.user_id = verified_actor_id");
    expect(migration).not.toContain("p_actor_email");
    expect(acceptance).toContain("candidate status accepted a missing actor");
  });

  it("contains no recruitment write operation", () => {
    expect(migration).not.toMatch(
      /\bINSERT\s+INTO\s+public\.(?:applicants|candidate_answers|email_otp_codes)\b/iu,
    );
    expect(migration).not.toMatch(/\bUPDATE\s+public\./iu);
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/iu);
  });

  it("uses existing indexed lookup columns and creates no speculative index", () => {
    expect(migration).toContain("lower(applicant.email)");
    expect(migration).toContain("applicant.user_id");
    expect(migration).not.toMatch(/CREATE\s+(?:UNIQUE\s+)?INDEX/iu);
  });

  it("accepts only with no direct applicant, answer or OTP-table read grant", () => {
    expect(acceptance).toContain("public.applicants");
    expect(acceptance).toContain("public.candidate_answers");
    expect(acceptance).toContain("public.email_otp_codes");
    expect(acceptance).toContain("ROLLBACK;");
  });
});
