import "server-only";

import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isApplicationStatus, type ApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import { platformCloudSqlExecutor } from "@/lib/platform/cloud-sql";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;

export type ExistingApplicationMatch = Readonly<{
  id: string;
  draft: boolean;
  updated_at: string;
}>;

export type DraftGuard = Readonly<{
  id: string;
  draft: boolean;
  email: string;
}>;

export type DraftBasicsSnapshot = Readonly<{
  full_name: string;
  email: string;
  phone: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  university: string | null;
  role_interests: string[];
  role_other: string | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  github_url: string | null;
  twitter_url: string | null;
  availability: string | null;
  email_verified_at: string | null;
}>;

export type DraftSnapshot = Readonly<{
  basics: DraftBasicsSnapshot;
  answers: Readonly<Record<string, string>>;
}>;

export type SubmissionSnapshot = Readonly<{
  applicant: Readonly<{
    id: string;
    email: string;
    full_name: string;
    draft: boolean;
  }>;
  answers: Readonly<Record<string, string>>;
}>;

export type CandidateIdentity = Readonly<{
  userId: string;
  email: string | null;
}>;

export type CandidateApplicationStatus = Readonly<{
  id: string;
  full_name: string;
  email: string;
  role_interests: string[];
  status: ApplicationStatus;
  submitted_at: string | null;
  created_at: string;
  draft: boolean;
  email_verified_at: string | null;
  updated_at: string;
}>;

export interface PublicRecruitmentReadRepository {
  findByEmail(email: string): Promise<ExistingApplicationMatch[]>;
  getDraftGuard(applicantId: string): Promise<DraftGuard | null>;
  getDraftAnswers(applicantId: string): Promise<Record<string, string>>;
  getDraft(applicantId: string): Promise<DraftSnapshot | null>;
  getSubmission(applicantId: string): Promise<SubmissionSnapshot | null>;
  findLatestDraftForCandidate(identity: CandidateIdentity): Promise<string | null>;
}

export interface CandidateApplicationStatusRepository {
  listForCandidate(
    identity: CandidateIdentity,
  ): Promise<CandidateApplicationStatus[]>;
}

export type RecruitmentRepositoryErrorCode =
  | "RECRUITMENT_INPUT_INVALID"
  | "RECRUITMENT_SOURCE_READ_FAILED"
  | "RECRUITMENT_TARGET_RESPONSE_INVALID"
  | "RECRUITMENT_SHADOW_CONFIGURATION_INVALID";

export class RecruitmentRepositoryError extends Error {
  constructor(
    readonly code: RecruitmentRepositoryErrorCode,
    cause?: unknown,
  ) {
    super("The recruitment repository operation failed.", { cause });
    this.name = "RecruitmentRepositoryError";
  }
}

export function normalizeRecruitmentEmail(value: unknown): string | null {
  const email = String(value ?? "").trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) {
    return null;
  }
  return email;
}

function requireApplicantId(value: string): string {
  const applicantId = value.trim().toLowerCase();
  if (!UUID_RE.test(applicantId)) {
    throw new RecruitmentRepositoryError("RECRUITMENT_INPUT_INVALID");
  }
  return applicantId;
}

function requireCandidateIdentity(identity: CandidateIdentity): CandidateIdentity {
  const userId = requireApplicantId(identity.userId);
  const email = identity.email === null
    ? null
    : normalizeRecruitmentEmail(identity.email);
  if (identity.email !== null && email === null) {
    throw new RecruitmentRepositoryError("RECRUITMENT_INPUT_INVALID");
  }
  return { userId, email };
}

function providerError(cause: unknown): RecruitmentRepositoryError {
  return cause instanceof RecruitmentRepositoryError
    ? cause
    : new RecruitmentRepositoryError("RECRUITMENT_SOURCE_READ_FAILED", cause);
}

function answersFromRows(
  rows: ReadonlyArray<{ question_key: string; answer: string | null }>,
): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const row of rows) answers[row.question_key] = row.answer ?? "";
  return answers;
}

type ApplicantStatusRow = CandidateApplicationStatus;

function orderCandidateApplications(
  rows: CandidateApplicationStatus[],
): CandidateApplicationStatus[] {
  return [...rows].sort((left, right) => {
    const submitted = (right.submitted_at ?? "").localeCompare(
      left.submitted_at ?? "",
    );
    if (submitted !== 0) return submitted;
    const created = right.created_at.localeCompare(left.created_at);
    if (created !== 0) return created;
    return left.id.localeCompare(right.id);
  });
}

function uniqueById<Row extends { id: string }>(rows: Row[]): Row[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

/** Supabase is the source read implementation while it remains the sole writer. */
export class SupabaseRecruitmentReadRepository
implements PublicRecruitmentReadRepository, CandidateApplicationStatusRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async findByEmail(emailValue: string): Promise<ExistingApplicationMatch[]> {
    const email = normalizeRecruitmentEmail(emailValue);
    if (!email) throw new RecruitmentRepositoryError("RECRUITMENT_INPUT_INVALID");
    try {
      const { data, error } = await this.db
        .from("applicants")
        .select("id, draft, updated_at")
        .eq("email", email)
        .order("updated_at", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return data ?? [];
    } catch (error) {
      throw providerError(error);
    }
  }

  async getDraftGuard(applicantIdValue: string): Promise<DraftGuard | null> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { data, error } = await this.db
        .from("applicants")
        .select("id, draft, email")
        .eq("id", applicantId)
        .maybeSingle();
      if (error) throw error;
      return data;
    } catch (error) {
      throw providerError(error);
    }
  }

  async getDraftAnswers(applicantIdValue: string): Promise<Record<string, string>> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const guard = await this.getDraftGuard(applicantId);
      if (!guard?.draft) return {};
      const { data, error } = await this.db
        .from("candidate_answers")
        .select("question_key,answer")
        .eq("applicant_id", applicantId);
      if (error) throw error;
      return answersFromRows(data ?? []);
    } catch (error) {
      throw providerError(error);
    }
  }

  async getDraft(applicantIdValue: string): Promise<DraftSnapshot | null> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { data: app, error } = await this.db
        .from("applicants")
        .select(
          "full_name,email,phone,country,state,city,university,role_interests,role_other,linkedin_url,portfolio_url,github_url,twitter_url,availability,draft,email_verified_at",
        )
        .eq("id", applicantId)
        .maybeSingle();
      if (error) throw error;
      if (!app?.draft) return null;
      return {
        basics: {
          full_name: app.full_name,
          email: app.email,
          phone: app.phone,
          country: app.country,
          state: app.state,
          city: app.city,
          university: app.university,
          role_interests: app.role_interests ?? [],
          role_other: app.role_other,
          linkedin_url: app.linkedin_url,
          portfolio_url: app.portfolio_url,
          github_url: app.github_url,
          twitter_url: app.twitter_url,
          availability: app.availability,
          email_verified_at: app.email_verified_at,
        },
        answers: await this.getDraftAnswers(applicantId),
      };
    } catch (error) {
      throw providerError(error);
    }
  }

  async getSubmission(applicantIdValue: string): Promise<SubmissionSnapshot | null> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { data: applicant, error } = await this.db
        .from("applicants")
        .select("id, email, full_name, draft")
        .eq("id", applicantId)
        .maybeSingle();
      if (error) throw error;
      if (!applicant) return null;
      const { data: rows, error: answersError } = await this.db
        .from("candidate_answers")
        .select("question_key, answer")
        .eq("applicant_id", applicantId);
      if (answersError) throw answersError;
      return { applicant, answers: answersFromRows(rows ?? []) };
    } catch (error) {
      throw providerError(error);
    }
  }

  async findLatestDraftForCandidate(identityValue: CandidateIdentity): Promise<string | null> {
    const identity = requireCandidateIdentity(identityValue);
    try {
      const byUser = this.db
        .from("applicants")
        .select("id, updated_at")
        .eq("user_id", identity.userId)
        .eq("draft", true)
        .order("updated_at", { ascending: false })
        .limit(1);
      const byEmail = identity.email
        ? this.db
            .from("applicants")
            .select("id, updated_at")
            .eq("email", identity.email)
            .eq("draft", true)
            .order("updated_at", { ascending: false })
            .limit(1)
        : Promise.resolve({ data: [], error: null });
      const [userResult, emailResult] = await Promise.all([byUser, byEmail]);
      if (userResult.error) throw userResult.error;
      if (emailResult.error) throw emailResult.error;
      const rows = uniqueById([
        ...(userResult.data ?? []),
        ...(emailResult.data ?? []),
      ]).sort((left, right) => right.updated_at.localeCompare(left.updated_at));
      return rows[0]?.id ?? null;
    } catch (error) {
      throw providerError(error);
    }
  }

  async listForCandidate(identityValue: CandidateIdentity): Promise<CandidateApplicationStatus[]> {
    const identity = requireCandidateIdentity(identityValue);
    const columns =
      "id, full_name, email, role_interests, status, submitted_at, created_at, draft, email_verified_at, updated_at";
    try {
      const byUser = this.db
        .from("applicants")
        .select(columns)
        .eq("user_id", identity.userId);
      const byEmail = identity.email
        ? this.db.from("applicants").select(columns).eq("email", identity.email)
        : Promise.resolve({ data: [], error: null });
      const [userResult, emailResult] = await Promise.all([byUser, byEmail]);
      if (userResult.error) throw userResult.error;
      if (emailResult.error) throw emailResult.error;
      const rows = uniqueById([
        ...((userResult.data ?? []) as ApplicantStatusRow[]),
        ...((emailResult.data ?? []) as ApplicantStatusRow[]),
      ]);
      if (rows.some((row) => !isApplicationStatus(row.status))) {
        throw new RecruitmentRepositoryError(
          "RECRUITMENT_TARGET_RESPONSE_INVALID",
        );
      }
      return orderCandidateApplications(rows);
    } catch (error) {
      throw providerError(error);
    }
  }
}

export const CLOUD_SQL_RECRUITMENT_FIND_BY_EMAIL = `
SELECT * FROM accqui_runtime.recruitment_application_matches($1::text);
`;
export const CLOUD_SQL_RECRUITMENT_DRAFT_GUARD = `
SELECT * FROM accqui_runtime.recruitment_draft_guard($1::uuid);
`;
export const CLOUD_SQL_RECRUITMENT_DRAFT_SNAPSHOT = `
SELECT * FROM accqui_runtime.recruitment_draft_snapshot($1::uuid);
`;
export const CLOUD_SQL_RECRUITMENT_DRAFT_ANSWERS = `
SELECT * FROM accqui_runtime.recruitment_draft_answers($1::uuid);
`;
export const CLOUD_SQL_RECRUITMENT_SUBMISSION = `
SELECT * FROM accqui_runtime.recruitment_submission_snapshot($1::uuid);
`;
export const CLOUD_SQL_RECRUITMENT_CANDIDATE_STATUS = `
SELECT * FROM accqui_runtime.recruitment_candidate_applications();
`;

type CloudDraftSnapshotRow = DraftBasicsSnapshot & { draft: boolean };
type CloudSubmissionRow = SubmissionSnapshot["applicant"] & {
  question_key: string | null;
  answer: string | null;
};

function singleOrNull<Row>(rows: Row[]): Row | null {
  if (rows.length > 1) {
    throw new RecruitmentRepositoryError("RECRUITMENT_TARGET_RESPONSE_INVALID");
  }
  return rows[0] ?? null;
}

/** Read-only Cloud SQL adapter. It has no mutation methods by design. */
export class CloudSqlPublicRecruitmentReadRepository
implements PublicRecruitmentReadRepository {
  constructor(private readonly db: PlatformSqlExecutor) {}

  async findByEmail(emailValue: string): Promise<ExistingApplicationMatch[]> {
    const email = normalizeRecruitmentEmail(emailValue);
    if (!email) throw new RecruitmentRepositoryError("RECRUITMENT_INPUT_INVALID");
    try {
      const { rows } = await this.db.query<ExistingApplicationMatch>(
        CLOUD_SQL_RECRUITMENT_FIND_BY_EMAIL,
        [email],
      );
      return rows;
    } catch (error) {
      throw providerError(error);
    }
  }

  async getDraftGuard(applicantIdValue: string): Promise<DraftGuard | null> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { rows } = await this.db.query<DraftGuard>(
        CLOUD_SQL_RECRUITMENT_DRAFT_GUARD,
        [applicantId],
      );
      return singleOrNull(rows);
    } catch (error) {
      throw providerError(error);
    }
  }

  async getDraftAnswers(applicantIdValue: string): Promise<Record<string, string>> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { rows } = await this.db.query<{
        question_key: string;
        answer: string | null;
      }>(CLOUD_SQL_RECRUITMENT_DRAFT_ANSWERS, [applicantId]);
      return answersFromRows(rows);
    } catch (error) {
      throw providerError(error);
    }
  }

  async getDraft(applicantIdValue: string): Promise<DraftSnapshot | null> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { rows } = await this.db.query<CloudDraftSnapshotRow>(
        CLOUD_SQL_RECRUITMENT_DRAFT_SNAPSHOT,
        [applicantId],
      );
      const app = singleOrNull(rows);
      if (!app?.draft) return null;
      const basics: DraftBasicsSnapshot = {
        full_name: app.full_name,
        email: app.email,
        phone: app.phone,
        country: app.country,
        state: app.state,
        city: app.city,
        university: app.university,
        role_interests: app.role_interests,
        role_other: app.role_other,
        linkedin_url: app.linkedin_url,
        portfolio_url: app.portfolio_url,
        github_url: app.github_url,
        twitter_url: app.twitter_url,
        availability: app.availability,
        email_verified_at: app.email_verified_at,
      };
      return { basics, answers: await this.getDraftAnswers(applicantId) };
    } catch (error) {
      throw providerError(error);
    }
  }

  async getSubmission(applicantIdValue: string): Promise<SubmissionSnapshot | null> {
    const applicantId = requireApplicantId(applicantIdValue);
    try {
      const { rows } = await this.db.query<CloudSubmissionRow>(
        CLOUD_SQL_RECRUITMENT_SUBMISSION,
        [applicantId],
      );
      if (rows.length === 0) return null;
      const first = rows[0];
      if (!first) return null;
      const answers: Record<string, string> = {};
      for (const row of rows) {
        if (
          row.id !== first.id ||
          row.email !== first.email ||
          row.full_name !== first.full_name ||
          row.draft !== first.draft
        ) {
          throw new RecruitmentRepositoryError(
            "RECRUITMENT_TARGET_RESPONSE_INVALID",
          );
        }
        if (row.question_key !== null) answers[row.question_key] = row.answer ?? "";
      }
      return {
        applicant: {
          id: first.id,
          email: first.email,
          full_name: first.full_name,
          draft: first.draft,
        },
        answers,
      };
    } catch (error) {
      throw providerError(error);
    }
  }

  async findLatestDraftForCandidate(): Promise<string | null> {
    throw new RecruitmentRepositoryError("RECRUITMENT_INPUT_INVALID");
  }
}

/** Actor-scoped Cloud SQL status reader; the transaction installs the verified UID. */
export class CloudSqlCandidateApplicationStatusRepository
implements CandidateApplicationStatusRepository {
  constructor(private readonly platform: PlatformRepository) {}

  async listForCandidate(identityValue: CandidateIdentity): Promise<CandidateApplicationStatus[]> {
    const identity = requireCandidateIdentity(identityValue);
    try {
      return await this.platform.withActor(
        { userId: identity.userId },
        async (session) => {
          const { rows } = await session.query<ApplicantStatusRow>(
            CLOUD_SQL_RECRUITMENT_CANDIDATE_STATUS,
            [],
          );
          if (rows.some((row) => !isApplicationStatus(row.status))) {
            throw new RecruitmentRepositoryError(
              "RECRUITMENT_TARGET_RESPONSE_INVALID",
            );
          }
          return orderCandidateApplications(uniqueById(rows));
        },
      );
    } catch (error) {
      throw providerError(error);
    }
  }
}

export type RecruitmentShadowOperation =
  | "find_by_email"
  | "draft_guard"
  | "draft_answers"
  | "draft_snapshot"
  | "submission_snapshot"
  | "latest_candidate_draft"
  | "candidate_status";
export type RecruitmentShadowStatus = "match" | "mismatch" | "unavailable";
export type RecruitmentShadowReporter = (
  operation: RecruitmentShadowOperation,
  status: RecruitmentShadowStatus,
) => void;

function defaultShadowReporter(
  operation: RecruitmentShadowOperation,
  status: RecruitmentShadowStatus,
): void {
  const payload = { operation, status };
  if (status === "match") console.info("[recruitment-shadow]", payload);
  else console.warn("[recruitment-shadow]", payload);
}

function observeShadow<Result>(
  operation: RecruitmentShadowOperation,
  authoritative: Result,
  readTarget: () => Promise<Result>,
  report: RecruitmentShadowReporter,
): void {
  void readTarget()
    .then((target) => {
      report(operation, isDeepStrictEqual(authoritative, target) ? "match" : "mismatch");
    })
    .catch(() => report(operation, "unavailable"));
}

/** Always returns the Supabase result; Cloud SQL is observation-only. */
export class ShadowPublicRecruitmentReadRepository
implements PublicRecruitmentReadRepository {
  constructor(
    private readonly authoritative: PublicRecruitmentReadRepository,
    private readonly target: PublicRecruitmentReadRepository,
    private readonly report: RecruitmentShadowReporter = defaultShadowReporter,
  ) {}

  private async read<Result>(
    operation: RecruitmentShadowOperation,
    source: () => Promise<Result>,
    target: () => Promise<Result>,
  ): Promise<Result> {
    const authoritative = await source();
    observeShadow(operation, authoritative, target, this.report);
    return authoritative;
  }

  findByEmail(email: string): Promise<ExistingApplicationMatch[]> {
    return this.read(
      "find_by_email",
      () => this.authoritative.findByEmail(email),
      () => this.target.findByEmail(email),
    );
  }

  getDraftGuard(applicantId: string): Promise<DraftGuard | null> {
    return this.read(
      "draft_guard",
      () => this.authoritative.getDraftGuard(applicantId),
      () => this.target.getDraftGuard(applicantId),
    );
  }

  getDraftAnswers(applicantId: string): Promise<Record<string, string>> {
    return this.read(
      "draft_answers",
      () => this.authoritative.getDraftAnswers(applicantId),
      () => this.target.getDraftAnswers(applicantId),
    );
  }

  getDraft(applicantId: string): Promise<DraftSnapshot | null> {
    return this.read(
      "draft_snapshot",
      () => this.authoritative.getDraft(applicantId),
      () => this.target.getDraft(applicantId),
    );
  }

  getSubmission(applicantId: string): Promise<SubmissionSnapshot | null> {
    return this.read(
      "submission_snapshot",
      () => this.authoritative.getSubmission(applicantId),
      () => this.target.getSubmission(applicantId),
    );
  }

  findLatestDraftForCandidate(identity: CandidateIdentity): Promise<string | null> {
    // Authenticated reads require an actor-scoped PlatformRepository. The
    // public shadow adapter deliberately has no such authority, so this read
    // remains Supabase-only until the candidate portal adopts the separate
    // CloudSqlCandidateApplicationStatusRepository boundary.
    return this.authoritative.findLatestDraftForCandidate(identity);
  }
}

export class ShadowCandidateApplicationStatusRepository
implements CandidateApplicationStatusRepository {
  constructor(
    private readonly authoritative: CandidateApplicationStatusRepository,
    private readonly target: CandidateApplicationStatusRepository,
    private readonly report: RecruitmentShadowReporter = defaultShadowReporter,
  ) {}

  async listForCandidate(identity: CandidateIdentity): Promise<CandidateApplicationStatus[]> {
    const authoritative = await this.authoritative.listForCandidate(identity);
    observeShadow(
      "candidate_status",
      authoritative,
      () => this.target.listForCandidate(identity),
      this.report,
    );
    return authoritative;
  }
}

type RecruitmentEnvironment = Readonly<Record<string, string | undefined>>;

function exactCloudSqlShadowRuntime(environmentVariables: RecruitmentEnvironment): boolean {
  const project = environmentVariables.GOOGLE_CLOUD_PROJECT;
  const environment = environmentVariables.ACCQUI_DEPLOYMENT_ENVIRONMENT;
  const instance = environmentVariables.ACCQUI_PLATFORM_SQL_INSTANCE;
  const user = environmentVariables.ACCQUI_PLATFORM_SQL_USER?.replace(
    /\.gserviceaccount\.com$/u,
    "",
  );
  if (project !== "accqui-rewards-production") return false;
  if (environment === "staging") {
    return (
      instance ===
        "accqui-rewards-production:europe-west2:accqui-platform-staging" &&
      user === "accqui-platform-runtime-stg@accqui-rewards-production.iam"
    );
  }
  if (environment === "production") {
    return (
      instance ===
        "accqui-rewards-production:europe-west2:accqui-platform-production" &&
      user === "accqui-platform-runtime-prod@accqui-rewards-production.iam"
    );
  }
  return false;
}

export type RecruitmentReadMode = "supabase" | "shadow";

export function resolveRecruitmentReadMode(
  environmentVariables: RecruitmentEnvironment = process.env,
): RecruitmentReadMode {
  const mode = environmentVariables.ACCQUI_RECRUITMENT_READ_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (
    mode === "shadow" &&
    environmentVariables.ACCQUI_RECRUITMENT_CLOUDSQL_SHADOW_ENABLED === "true" &&
    exactCloudSqlShadowRuntime(environmentVariables)
  ) {
    return mode;
  }
  throw new RecruitmentRepositoryError(
    "RECRUITMENT_SHADOW_CONFIGURATION_INVALID",
  );
}

/**
 * Public application reads remain Supabase-authoritative. `shadow` is a
 * comparison mode only; there is intentionally no Cloud SQL authority mode.
 */
export function publicRecruitmentReadRepository(): PublicRecruitmentReadRepository {
  const mode = resolveRecruitmentReadMode();
  const source = new SupabaseRecruitmentReadRepository(supabaseAdmin());
  if (mode === "supabase") return source;
  return new ShadowPublicRecruitmentReadRepository(
    source,
    new CloudSqlPublicRecruitmentReadRepository(platformCloudSqlExecutor()),
  );
}
