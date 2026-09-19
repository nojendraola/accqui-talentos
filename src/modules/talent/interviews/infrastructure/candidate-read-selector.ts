import "server-only";

import type { CandidateBookingPageRepository } from "../application/load-candidate-booking-page";
import type { CandidateCalendarRepository } from "../application/load-candidate-interview-calendar";
import { candidateCapabilityContext } from "./candidate-capability-context";
import { CandidateInterviewReadError } from "./candidate-read-contract";
import {
  CloudSqlCandidateBookingPageRepository,
  CloudSqlCandidateCalendarRepository,
} from "./cloud-sql-candidate-read-repositories";
import {
  ShadowCandidateBookingPageRepository,
  ShadowCandidateCalendarRepository,
  type CandidateInterviewShadowObserver,
} from "./shadow-candidate-read-repositories";
import { createSupabaseCandidateBookingReadRepository } from "./supabase-candidate-booking-read-repository";
import { createSupabaseCandidateCalendarRepository } from "./supabase-candidate-calendar-repository";

export type CandidateInterviewReadMode = "supabase" | "shadow";
export type CandidateInterviewReadEnvironment = Readonly<
  Record<string, string | undefined>
>;

type CandidateReadFactories = Readonly<{
  supabaseBooking(): CandidateBookingPageRepository;
  cloudSqlBooking(): CandidateBookingPageRepository;
  supabaseCalendar(): CandidateCalendarRepository;
  cloudSqlCalendar(): CandidateCalendarRepository;
}>;

export type CandidateReadSelectionOptions = Readonly<{
  environment?: CandidateInterviewReadEnvironment;
  factories?: CandidateReadFactories;
  observer?: CandidateInterviewShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const REGION = "europe-west2";
const DATABASE = "accqui_platform";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

export function resolveCandidateInterviewReadMode(
  environment: CandidateInterviewReadEnvironment = process.env,
): CandidateInterviewReadMode {
  const mode = environment.ACCQUI_INTERVIEW_READ_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (
    mode !== "shadow" ||
    environment.ACCQUI_INTERVIEW_CLOUDSQL_SHADOW_ENABLED !== "true" ||
    environment.ACCQUI_INTERVIEW_CLOUDSQL_WRITES_ENABLED === "true" ||
    environment.GOOGLE_CLOUD_PROJECT !== PROJECT ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== DATABASE
  ) {
    throw new CandidateInterviewReadError(
      "CANDIDATE_READ_CONFIGURATION_INVALID",
    );
  }

  const deployment = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT;
  const instance = environment.ACCQUI_PLATFORM_SQL_INSTANCE;
  const user = normalizedDatabaseUser(environment.ACCQUI_PLATFORM_SQL_USER);
  const staging =
    deployment === "staging" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-staging` &&
    user === `accqui-platform-runtime-stg@${PROJECT}.iam`;
  const production =
    deployment === "production" &&
    environment.ACCQUI_INTERVIEW_PRODUCTION_SHADOW_READS_APPROVED === "true" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;
  if (!staging && !production) {
    throw new CandidateInterviewReadError(
      "CANDIDATE_READ_CONFIGURATION_INVALID",
    );
  }
  return mode;
}

function runtimeFactories(): CandidateReadFactories {
  return {
    supabaseBooking: createSupabaseCandidateBookingReadRepository,
    cloudSqlBooking: () =>
      new CloudSqlCandidateBookingPageRepository(candidateCapabilityContext()),
    supabaseCalendar: createSupabaseCandidateCalendarRepository,
    cloudSqlCalendar: () =>
      new CloudSqlCandidateCalendarRepository(candidateCapabilityContext()),
  };
}

export function candidateBookingPageReadRepository(
  options: CandidateReadSelectionOptions = {},
): CandidateBookingPageRepository {
  const environment = options.environment ?? process.env;
  const factories = options.factories ?? runtimeFactories();
  if (resolveCandidateInterviewReadMode(environment) === "supabase") {
    return factories.supabaseBooking();
  }
  return new ShadowCandidateBookingPageRepository(
    factories.supabaseBooking(),
    factories.cloudSqlBooking(),
    options.observer,
  );
}

export function candidateCalendarReadRepository(
  options: CandidateReadSelectionOptions = {},
): CandidateCalendarRepository {
  const environment = options.environment ?? process.env;
  const factories = options.factories ?? runtimeFactories();
  if (resolveCandidateInterviewReadMode(environment) === "supabase") {
    return factories.supabaseCalendar();
  }
  return new ShadowCandidateCalendarRepository(
    factories.supabaseCalendar(),
    factories.cloudSqlCalendar(),
    options.observer,
  );
}
