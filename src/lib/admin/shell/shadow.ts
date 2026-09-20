import "server-only";

import { isDeepStrictEqual } from "node:util";
import type {
  AdminShellActor,
  AdminApplicationsPage,
  AdminApplicationsQuery,
  AdminDashboardSnapshot,
  AdminShellProfile,
  AdminShellReadRepository,
} from "./contract";

export type AdminShellShadowOperation =
  | "profile"
  | "paused_template_keys"
  | "dashboard_snapshot"
  | "applications_page";
export type AdminShellShadowStatus =
  | "MATCH"
  | "MISMATCH"
  | "SHADOW_UNAVAILABLE";
export type AdminShellShadowEvent = Readonly<{
  domain: "ADMIN_SHELL_READS";
  operation: AdminShellShadowOperation;
  status: AdminShellShadowStatus;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
}>;
export type AdminShellShadowObserver = (event: AdminShellShadowEvent) => void;

function defaultObserver(event: AdminShellShadowEvent): void {
  console.info("[admin-shell-shadow]", event);
}

export class ShadowAdminShellReadRepository
implements AdminShellReadRepository {
  constructor(
    private readonly authoritative: AdminShellReadRepository,
    private readonly shadow: AdminShellReadRepository,
    private readonly observe: AdminShellShadowObserver = defaultObserver,
  ) {}

  private async compare<Result>(
    operation: AdminShellShadowOperation,
    authoritativeRead: () => Promise<Result>,
    shadowRead: () => Promise<Result>,
  ): Promise<Result> {
    const authoritative = await authoritativeRead();
    let status: AdminShellShadowStatus;
    try {
      status = isDeepStrictEqual(authoritative, await shadowRead())
        ? "MATCH"
        : "MISMATCH";
    } catch {
      status = "SHADOW_UNAVAILABLE";
    }
    this.observe({
      domain: "ADMIN_SHELL_READS",
      operation,
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    });
    return authoritative;
  }

  getAdminProfile(actor: AdminShellActor): Promise<AdminShellProfile | null> {
    return this.compare(
      "profile",
      () => this.authoritative.getAdminProfile(actor),
      () => this.shadow.getAdminProfile(actor),
    );
  }

  listPausedTemplateKeys(actor: AdminShellActor): Promise<readonly string[]> {
    return this.compare(
      "paused_template_keys",
      () => this.authoritative.listPausedTemplateKeys(actor),
      () => this.shadow.listPausedTemplateKeys(actor),
    );
  }

  getDashboardSnapshot(
    actor: AdminShellActor,
  ): Promise<AdminDashboardSnapshot> {
    return this.compare(
      "dashboard_snapshot",
      () => this.authoritative.getDashboardSnapshot(actor),
      () => this.shadow.getDashboardSnapshot(actor),
    );
  }

  listApplications(
    actor: AdminShellActor,
    query: AdminApplicationsQuery,
  ): Promise<AdminApplicationsPage> {
    return this.compare(
      "applications_page",
      () => this.authoritative.listApplications(actor, query),
      () => this.shadow.listApplications(actor, query),
    );
  }
}
