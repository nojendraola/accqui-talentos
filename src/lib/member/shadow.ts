import "server-only";

import { isDeepStrictEqual } from "node:util";
import type {
  MemberActor,
  MemberBetaTester,
  MemberFeatureRequest,
  MemberNotificationSnapshot,
  MemberReadRepository,
} from "./contract";

export type MemberShadowOperation =
  | "notifications"
  | "beta_tester"
  | "feature_requests";
export type MemberShadowStatus =
  | "MATCH"
  | "MISMATCH"
  | "SHADOW_UNAVAILABLE"
  | "SHADOW_SKIPPED_SIGNED_OUT";
export type MemberShadowEvent = Readonly<{
  domain: "MEMBER_READS";
  operation: MemberShadowOperation;
  status: MemberShadowStatus;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
}>;
export type MemberShadowObserver = (event: MemberShadowEvent) => void;

function defaultObserver(event: MemberShadowEvent): void {
  // Closed vocabulary only: no UID, content, title, email, URL or error data.
  console.info("[member-read-shadow]", event);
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

/** Supabase always wins; Cloud SQL can emit only a status-only comparison. */
export class ShadowMemberReadRepository implements MemberReadRepository {
  constructor(
    private readonly authoritative: MemberReadRepository,
    private readonly shadow: MemberReadRepository,
    private readonly observe: MemberShadowObserver = defaultObserver,
  ) {}

  private async compare<Result>(
    operation: MemberShadowOperation,
    authoritativeRead: () => Promise<Result>,
    shadowRead: () => Promise<Result>,
  ): Promise<Result> {
    const authoritative = await authoritativeRead();
    let status: MemberShadowStatus;
    try {
      status = isDeepStrictEqual(
        normalize(authoritative),
        normalize(await shadowRead()),
      )
        ? "MATCH"
        : "MISMATCH";
    } catch {
      status = "SHADOW_UNAVAILABLE";
    }
    this.observe({
      domain: "MEMBER_READS",
      operation,
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    });
    return authoritative;
  }

  getNotificationSnapshot(
    actor: MemberActor,
    limit: number,
  ): Promise<MemberNotificationSnapshot> {
    return this.compare(
      "notifications",
      () => this.authoritative.getNotificationSnapshot(actor, limit),
      () => this.shadow.getNotificationSnapshot(actor, limit),
    );
  }

  getBetaTester(actor: MemberActor): Promise<MemberBetaTester | null> {
    return this.compare(
      "beta_tester",
      () => this.authoritative.getBetaTester(actor),
      () => this.shadow.getBetaTester(actor),
    );
  }

  async listFeatureRequests(
    actor?: MemberActor,
  ): Promise<readonly MemberFeatureRequest[]> {
    if (!actor) {
      const authoritative = await this.authoritative.listFeatureRequests();
      this.observe({
        domain: "MEMBER_READS",
        operation: "feature_requests",
        status: "SHADOW_SKIPPED_SIGNED_OUT",
        authoritativeProvider: "SUPABASE",
        shadowProvider: "CLOUD_SQL",
      });
      return authoritative;
    }
    return this.compare(
      "feature_requests",
      () => this.authoritative.listFeatureRequests(actor),
      () => this.shadow.listFeatureRequests(actor),
    );
  }
}
