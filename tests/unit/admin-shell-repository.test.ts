import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_SHELL_PAUSED_TEMPLATE_KEYS_SQL,
  ADMIN_SHELL_PROFILE_SQL,
  CloudSqlAdminShellReadRepository,
} from "@/lib/admin/shell/cloud-sql";
import {
  AdminShellRepositoryError,
  type AdminShellActor,
  type AdminShellProfile,
  type AdminShellReadRepository,
} from "@/lib/admin/shell/contract";
import {
  adminShellReadRepository,
  resolveAdminShellReadMode,
} from "@/lib/admin/shell/selector";
import {
  ShadowAdminShellReadRepository,
  type AdminShellShadowEvent,
} from "@/lib/admin/shell/shadow";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";

const actor: AdminShellActor = {
  userId: "11111111-1111-4111-8111-111111111111",
};
const profile: AdminShellProfile = {
  userId: actor.userId,
  role: "super_admin",
  fullName: "Founder",
  email: "founder@example.test",
};

function repository(
  overrides: Partial<AdminShellReadRepository> = {},
): AdminShellReadRepository {
  return {
    async getAdminProfile() { return profile; },
    async listPausedTemplateKeys() { return ["application-received"]; },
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

describe("admin shell repository selection", () => {
  const target = {
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
    ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
    ACCQUI_PLATFORM_SQL_INSTANCE:
      "accqui-rewards-production:europe-west2:accqui-platform-staging",
    ACCQUI_PLATFORM_SQL_USER:
      "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
  };

  it("defaults to Supabase without constructing Cloud SQL", () => {
    const source = repository();
    const cloudSql = vi.fn(() => repository());
    expect(adminShellReadRepository({
      environment: {},
      factories: { supabase: () => source, cloudSql },
    })).toBe(source);
    expect(cloudSql).not.toHaveBeenCalled();
  });

  it("allows Cloud SQL authority only on exact staging with Identity Platform", () => {
    expect(resolveAdminShellReadMode({
      ...target,
      ACCQUI_ADMIN_SHELL_READ_MODE: "cloud-sql",
      ACCQUI_ADMIN_SHELL_CLOUDSQL_AUTHORITY_ENABLED: "true",
      ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    })).toBe("cloud-sql");
  });

  it("does not construct Supabase in Cloud SQL authority mode", () => {
    const source = vi.fn(() => repository());
    const cloudSql = repository();
    expect(adminShellReadRepository({
      environment: {
        ...target,
        ACCQUI_ADMIN_SHELL_READ_MODE: "cloud-sql",
        ACCQUI_ADMIN_SHELL_CLOUDSQL_AUTHORITY_ENABLED: "true",
        ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
      },
      factories: { supabase: source, cloudSql: () => cloudSql },
    })).toBe(cloudSql);
    expect(source).not.toHaveBeenCalled();
  });

  it("refuses production Cloud SQL authority even with copied flags", () => {
    expect(() => resolveAdminShellReadMode({
      ...target,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
      ACCQUI_ADMIN_SHELL_READ_MODE: "cloud-sql",
      ACCQUI_ADMIN_SHELL_CLOUDSQL_AUTHORITY_ENABLED: "true",
      ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    })).toThrowError(expect.objectContaining({
      code: "ADMIN_SHELL_CLOUDSQL_TARGET_REFUSED",
    } satisfies Partial<AdminShellRepositoryError>));
  });

  it("requires explicit shadow and production-shadow gates", () => {
    expect(() => resolveAdminShellReadMode({
      ...target,
      ACCQUI_ADMIN_SHELL_READ_MODE: "shadow",
    })).toThrowError(expect.objectContaining({
      code: "ADMIN_SHELL_SHADOW_GATE_CLOSED",
    } satisfies Partial<AdminShellRepositoryError>));

    expect(resolveAdminShellReadMode({
      ...target,
      ACCQUI_ADMIN_SHELL_READ_MODE: "shadow",
      ACCQUI_ADMIN_SHELL_SHADOW_READS_ENABLED: "true",
    })).toBe("shadow");
  });
});

describe("CloudSqlAdminShellReadRepository", () => {
  it("runs both reads under the exact actor-bound transaction", async () => {
    const identities: unknown[] = [];
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const repo = new CloudSqlAdminShellReadRepository(platform((text, values) => {
      calls.push({ text, values });
      if (text === ADMIN_SHELL_PROFILE_SQL) {
        return [{
          user_id: actor.userId,
          role: "super_admin",
          full_name: "Founder",
          email: "founder@example.test",
        }];
      }
      if (text === ADMIN_SHELL_PAUSED_TEMPLATE_KEYS_SQL) {
        return [{ template_key: "one" }, { template_key: "two" }];
      }
      throw new Error("unexpected query");
    }, identities));

    await expect(repo.getAdminProfile(actor)).resolves.toEqual(profile);
    await expect(repo.listPausedTemplateKeys(actor)).resolves.toEqual([
      "one",
      "two",
    ]);
    expect(identities).toEqual([
      { userId: actor.userId },
      { userId: actor.userId },
    ]);
    expect(calls.every((call) => call.values.length === 0)).toBe(true);
  });

  it("rejects a mismatched target UID and an invalid actor", async () => {
    const identities: unknown[] = [];
    const repo = new CloudSqlAdminShellReadRepository(platform(() => [{
      user_id: "22222222-2222-4222-8222-222222222222",
      role: "admin",
      full_name: null,
      email: "admin@example.test",
    }], identities));

    await expect(repo.getAdminProfile(actor)).rejects.toMatchObject({
      code: "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
    });
    await expect(repo.getAdminProfile({ userId: "not-a-uuid" })).rejects
      .toMatchObject({ code: "ADMIN_SHELL_ACTOR_INVALID" });
    expect(identities).toHaveLength(1);
  });
});

describe("ShadowAdminShellReadRepository", () => {
  it("returns Supabase and emits PII-free mismatch telemetry", async () => {
    const events: AdminShellShadowEvent[] = [];
    const repo = new ShadowAdminShellReadRepository(
      repository(),
      repository({ async getAdminProfile() { return null; } }),
      (event) => events.push(event),
    );

    await expect(repo.getAdminProfile(actor)).resolves.toEqual(profile);
    expect(events).toEqual([{
      domain: "ADMIN_SHELL_READS",
      operation: "profile",
      status: "MISMATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    }]);
    expect(JSON.stringify(events)).not.toContain(actor.userId);
    expect(JSON.stringify(events)).not.toContain(profile.email);
  });

  it("contains target errors without changing the source result", async () => {
    const events: AdminShellShadowEvent[] = [];
    const repo = new ShadowAdminShellReadRepository(
      repository(),
      repository({
        async listPausedTemplateKeys() {
          throw new Error("private target detail");
        },
      }),
      (event) => events.push(event),
    );
    await expect(repo.listPausedTemplateKeys(actor)).resolves.toEqual([
      "application-received",
    ]);
    expect(events[0]?.status).toBe("SHADOW_UNAVAILABLE");
    expect(JSON.stringify(events)).not.toContain("private target detail");
  });
});

describe("admin shell source boundary", () => {
  it("keeps layout and shared guards behind the repository", () => {
    for (const path of [
      "../../src/app/admin/layout.tsx",
      "../../src/lib/admin/guards.ts",
    ]) {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      expect(source).toContain("adminShellReadRepository");
      expect(source).not.toContain("@/lib/supabase/");
    }
  });

  it("binds source profile reads to the verified UID before global reads", () => {
    const source = readFileSync(
      new URL("../../src/lib/admin/shell/supabase.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('.eq("id", userId)');
    expect(source).toContain("await this.getAdminProfile(actor)");
    expect(source).not.toContain('.eq("email"');
  });
});
