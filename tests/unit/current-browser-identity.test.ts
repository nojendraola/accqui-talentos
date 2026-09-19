import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import {
  currentBrowserIdentity,
  currentBrowserUserId,
  dualLegacyGraceActive,
} from "@/lib/auth/current-browser-identity";

const USER_ID = "1696cb49-0077-4ad1-8e67-3bfa2b0810b8";
const OTHER_USER_ID = "5d20ce6a-1dde-4f44-b06f-80e426d72792";
const START = Date.UTC(2026, 8, 18, 12, 0, 0);

function graceEnv(
  overrides: Partial<NodeJS.ProcessEnv> = {},
): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    ACCQUI_BROWSER_IDENTITY_MODE: "dual",
    ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_ENABLED: "true",
    ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_STARTED_AT:
      "2026-09-18T12:00:00.000Z",
    ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_UNTIL:
      "2026-09-25T12:00:00.000Z",
    ...overrides,
  };
}

function testEnv(
  values: Partial<NodeJS.ProcessEnv> = {},
): NodeJS.ProcessEnv {
  return { NODE_ENV: "test", ...values };
}

describe("current browser identity", () => {
  it("uses only a verified Supabase identity by default", async () => {
    const readIdentityPlatform = vi.fn();
    await expect(
      currentBrowserIdentity({
        env: testEnv(),
        readSupabase: async () => ({ status: "authenticated", userId: USER_ID }),
        readIdentityPlatform,
      }),
    ).resolves.toEqual({
      ok: true,
      identity: { userId: USER_ID, mode: "supabase", assurance: "supabase" },
    });
    expect(readIdentityPlatform).not.toHaveBeenCalled();
  });

  it("uses only the tenant-verified session in Identity Platform mode", async () => {
    const readSupabase = vi.fn();
    await expect(
      currentBrowserIdentity({
        env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform" }),
        readSupabase,
        readIdentityPlatform: async () => ({
          status: "authenticated",
          userId: USER_ID,
        }),
      }),
    ).resolves.toEqual({
      ok: true,
      identity: {
        userId: USER_ID,
        mode: "identity-platform",
        assurance: "identity-platform",
      },
    });
    expect(readSupabase).not.toHaveBeenCalled();
  });

  it("requires exact UID equality when both dual sessions exist", async () => {
    const matching = await currentBrowserIdentity({
      env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "dual" }),
      readSupabase: async () => ({ status: "authenticated", userId: USER_ID }),
      readIdentityPlatform: async () => ({ status: "authenticated", userId: USER_ID }),
    });
    expect(matching).toEqual({
      ok: true,
      identity: { userId: USER_ID, mode: "dual", assurance: "dual" },
    });

    const mismatched = await currentBrowserIdentity({
      env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "dual" }),
      readSupabase: async () => ({ status: "authenticated", userId: USER_ID }),
      readIdentityPlatform: async () => ({
        status: "authenticated",
        userId: OTHER_USER_ID,
      }),
    });
    expect(mismatched).toEqual({ ok: false, reason: "identity-mismatch" });
  });

  it("exposes a security-sensitive email only when selected providers agree", async () => {
    await expect(
      currentBrowserIdentity({
        env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "dual" }),
        readSupabase: async () => ({
          status: "authenticated",
          userId: USER_ID,
          verifiedEmail: "founder@accqui.com",
        }),
        readIdentityPlatform: async () => ({
          status: "authenticated",
          userId: USER_ID,
          verifiedEmail: "founder@accqui.com",
        }),
      }),
    ).resolves.toMatchObject({
      ok: true,
      identity: { verifiedEmail: "founder@accqui.com" },
    });

    const mismatch = await currentBrowserIdentity({
      env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "dual" }),
      readSupabase: async () => ({
        status: "authenticated",
        userId: USER_ID,
        verifiedEmail: "first@accqui.com",
      }),
      readIdentityPlatform: async () => ({
        status: "authenticated",
        userId: USER_ID,
        verifiedEmail: "second@accqui.com",
      }),
    });
    expect(mismatch.ok && mismatch.identity.verifiedEmail).toBeFalsy();
  });

  it("accepts a Supabase-only legacy session only inside the bounded grace window", async () => {
    await expect(
      currentBrowserIdentity({
        env: graceEnv(),
        now: () => START + 60_000,
        readSupabase: async () => ({ status: "authenticated", userId: USER_ID }),
        readIdentityPlatform: async () => ({ status: "absent" }),
      }),
    ).resolves.toEqual({
      ok: true,
      identity: {
        userId: USER_ID,
        mode: "dual",
        assurance: "dual-legacy-grace",
      },
    });

    await expect(
      currentBrowserIdentity({
        env: graceEnv(),
        now: () => Date.UTC(2026, 8, 25, 12, 0, 0),
        readSupabase: async () => ({ status: "authenticated", userId: USER_ID }),
        readIdentityPlatform: async () => ({ status: "absent" }),
      }),
    ).resolves.toEqual({ ok: false, reason: "signed-out" });
  });

  it("never lets grace override a rejected or unavailable Identity Platform session", async () => {
    for (const status of ["rejected", "unavailable"] as const) {
      const result = await currentBrowserIdentity({
        env: graceEnv(),
        now: () => START + 60_000,
        readSupabase: async () => ({ status: "authenticated", userId: USER_ID }),
        readIdentityPlatform: async () => ({ status }),
      });
      expect(result).toEqual({
        ok: false,
        reason:
          status === "rejected"
            ? "verification-rejected"
            : "verification-unavailable",
      });
    }
  });

  it("fails closed for incomplete or one-sided dual sessions", async () => {
    await expect(
      currentBrowserIdentity({
        env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "dual" }),
        readSupabase: async () => ({ status: "absent" }),
        readIdentityPlatform: async () => ({
          status: "authenticated",
          userId: USER_ID,
        }),
      }),
    ).resolves.toEqual({ ok: false, reason: "signed-out" });
  });

  it("projects only the verified UID and collapses every failure to null", async () => {
    await expect(
      currentBrowserUserId({
        env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform" }),
        readIdentityPlatform: async () => ({
          status: "authenticated",
          userId: USER_ID,
        }),
      }),
    ).resolves.toBe(USER_ID);

    for (const status of ["absent", "rejected", "unavailable"] as const) {
      await expect(
        currentBrowserUserId({
          env: testEnv({ ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform" }),
          readIdentityPlatform: async () => ({ status }),
        }),
      ).resolves.toBeNull();
    }
  });

  it("keeps property cookie surfaces behind the shared verifier", () => {
    for (const path of [
      "entry-actions.ts",
      "inspection-actions.ts",
      "finding-actions.ts",
      "media-actions.ts",
      "property-ai-actions.ts",
      "video-actions.ts",
      "capture-actions.ts",
      "invite-actions.ts",
      "property-actions.ts",
      "[propertyId]/move-in/[inspectionId]/page.tsx",
      "join/[token]/page.tsx",
    ]) {
      const source = readFileSync(
        new URL(`../../src/app/property/${path}`, import.meta.url),
        "utf8",
      );
      expect(source).toContain("currentBrowserUserId");
      expect(source).not.toContain("supabaseServer");
      expect(source).not.toContain(".auth.getUser(");
    }
  });

  it("keeps admin invite and AI gates behind shared identity boundaries", () => {
    for (const path of [
      "../../src/app/accept-invite/[token]/page.tsx",
      "../../src/app/admin/team/actions.ts",
    ]) {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      expect(source).toContain("currentBrowserIdentity");
      expect(source).toContain("verifiedEmail");
      expect(source).not.toContain("supabaseServer");
      expect(source).not.toContain(".auth.getUser(");
    }

    const aiRoute = readFileSync(
      new URL("../../src/app/api/ai-review/route.ts", import.meta.url),
      "utf8",
    );
    expect(aiRoute).toContain("authorizeAdmin");
    expect(aiRoute).not.toContain("supabaseServer");
    expect(aiRoute).not.toContain(".auth.getUser(");
  });
});

describe("dual legacy grace configuration", () => {
  it("requires an explicit, positive, active window no longer than 30 days", () => {
    expect(dualLegacyGraceActive(graceEnv(), START + 1)).toBe(true);
    expect(
      dualLegacyGraceActive(
        graceEnv({ ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_ENABLED: "TRUE" }),
        START + 1,
      ),
    ).toBe(false);
    expect(
      dualLegacyGraceActive(
        graceEnv({ ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_STARTED_AT: "invalid" }),
        START + 1,
      ),
    ).toBe(false);
    expect(
      dualLegacyGraceActive(
        graceEnv({
          ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_UNTIL:
            "2026-10-19T12:00:00.000Z",
        }),
        START + 1,
      ),
    ).toBe(false);
  });
});
