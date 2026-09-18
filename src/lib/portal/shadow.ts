import "server-only";

import { isDeepStrictEqual } from "node:util";
import type {
  AccountPortalReadRepository,
  PortalActor,
  PortalDataRightsSnapshot,
  PortalFeedbackSnapshot,
  PortalHomeSnapshot,
} from "./contract";

export type PortalShadowOperation =
  | "own_profile"
  | "portal_home"
  | "feedback"
  | "data_rights";
export type PortalShadowStatus = "MATCH" | "MISMATCH" | "SHADOW_UNAVAILABLE";
export type PortalShadowEvent = Readonly<{
  domain: "ACCOUNT_PORTAL_READS";
  operation: PortalShadowOperation;
  status: PortalShadowStatus;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
}>;
export type PortalShadowObserver = (event: PortalShadowEvent) => void;

function defaultObserver(event: PortalShadowEvent): void {
  // Closed vocabulary only: no actor, email, application, report or error data.
  console.info("[account-portal-shadow]", event);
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

/** Supabase always wins; Cloud SQL can only produce a status-only comparison. */
export class ShadowAccountPortalReadRepository
implements AccountPortalReadRepository {
  constructor(
    private readonly authoritative: AccountPortalReadRepository,
    private readonly shadow: AccountPortalReadRepository,
    private readonly observe: PortalShadowObserver = defaultObserver,
  ) {}

  private async compare<Result>(
    operation: PortalShadowOperation,
    authoritativeRead: () => Promise<Result>,
    shadowRead: () => Promise<Result>,
  ): Promise<Result> {
    const authoritative = await authoritativeRead();
    let status: PortalShadowStatus;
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
      domain: "ACCOUNT_PORTAL_READS",
      operation,
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    });
    return authoritative;
  }

  getOwnProfile(actor: PortalActor) {
    return this.compare(
      "own_profile",
      () => this.authoritative.getOwnProfile(actor),
      () => this.shadow.getOwnProfile(actor),
    );
  }

  getHome(actor: PortalActor): Promise<PortalHomeSnapshot> {
    return this.compare(
      "portal_home",
      () => this.authoritative.getHome(actor),
      () => this.shadow.getHome(actor),
    );
  }

  getFeedback(actor: PortalActor): Promise<PortalFeedbackSnapshot> {
    return this.compare(
      "feedback",
      () => this.authoritative.getFeedback(actor),
      () => this.shadow.getFeedback(actor),
    );
  }

  getDataRights(actor: PortalActor): Promise<PortalDataRightsSnapshot> {
    return this.compare(
      "data_rights",
      () => this.authoritative.getDataRights(actor),
      () => this.shadow.getDataRights(actor),
    );
  }
}
