import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { CurrentBrowserIdentityResult } from "@/lib/auth/current-browser-identity";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { portalLegacyWritesAvailable } from "@/app/portal/write-capability";
import { mockDb } from "./mock-db";

const state = vi.hoisted(() => ({
  db: null as unknown as SupabaseClient<Database>,
  current: { ok: false, reason: "signed-out" } as CurrentBrowserIdentityResult,
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: vi.fn(async () => state.db) }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: vi.fn(() => state.db) }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: async () => state.current }));
vi.mock("@/lib/portal", () => ({ accountPortalReadRepository: () => ({
  getOwnProfile: async () => ({ fullName: "An Applicant", email: "actor@example.test", role: null }),
  getDataRights: async () => ({ account: { email: "actor@example.test", role: null }, applicantName: "An Applicant", deletionRequestedAt: null, exportRequestedAt: null }),
}) }));
vi.mock("@/components/portal/AccountSettingsForm", () => ({ AccountSettingsForm: () => "editable-account-controls" }));
vi.mock("@/components/portal/DataRights", () => ({ DataRights: () => "online-data-controls" }));
vi.mock("@/components/portal/PortalTopBar", () => ({ PortalTopBar: () => null }));

import SettingsPage from "@/app/portal/settings/page";
import DataPage from "@/app/portal/data/page";
import { exportMyData, requestDeletion } from "@/app/portal/data/actions";

beforeEach(() => {
  state.current = { ok: true, identity: { userId: "actor", mode: "supabase", assurance: "supabase" } };
  state.db = mockDb().db;
  vi.stubEnv("ACCQUI_PORTAL_READ_MODE", "supabase");
});
afterEach(() => vi.unstubAllEnvs());

describe("Careers legacy portal write capabilities", () => {
  it("fails closed for Identity Platform, dual identity and a GCP repository selector", () => {
    for (const mode of ["identity-platform", "dual"] as const) {
      expect(portalLegacyWritesAvailable({ userId: "actor", mode, assurance: mode }, {})).toBe(false);
    }
    expect(portalLegacyWritesAvailable({ userId: "actor", mode: "supabase", assurance: "supabase" }, { ACCQUI_PORTAL_READ_MODE: "cloud-sql" })).toBe(false);
    expect(portalLegacyWritesAvailable({ userId: "actor", mode: "supabase", assurance: "supabase" }, { ACCQUI_PORTAL_READ_MODE: "shadow" })).toBe(true);
  });

  it("reflects unsupported write capabilities on settings and data-rights pages", async () => {
    state.current = { ok: true, identity: { userId: "actor", mode: "identity-platform", assurance: "identity-platform" } };
    const settings = renderToStaticMarkup(await SettingsPage());
    const data = renderToStaticMarkup(await DataPage());
    expect(settings).toContain("changes are unavailable");
    expect(settings).toContain("An Applicant");
    expect(settings).not.toContain("editable-account-controls");
    expect(data).toContain("requests are unavailable");
    expect(data).toContain("hello@accqui.com");
    expect(data).not.toContain("online-data-controls");
    expect(data).not.toContain("ready now");
  });

  it("refuses direct data-rights action calls before any Supabase read or write", async () => {
    const mock = mockDb();
    state.db = mock.db;
    state.current = { ok: true, identity: { userId: "actor", mode: "identity-platform", assurance: "identity-platform" } };
    expect((await exportMyData()).ok).toBe(false);
    expect((await requestDeletion()).ok).toBe(false);
    expect(mock.getUser).not.toHaveBeenCalled();
    expect(mock.from).not.toHaveBeenCalled();
  });

  it("refuses a Supabase session for a different user and a non-Supabase repository", async () => {
    const mock = mockDb();
    state.db = mock.db;
    state.current = { ok: true, identity: { userId: "another-actor", mode: "supabase", assurance: "supabase" } };
    expect((await requestDeletion()).ok).toBe(false);
    expect(mock.from).not.toHaveBeenCalled();
    vi.stubEnv("ACCQUI_PORTAL_READ_MODE", "cloud-sql");
    mock.getUser.mockClear();
    expect((await exportMyData()).ok).toBe(false);
    expect(mock.getUser).not.toHaveBeenCalled();
  });

  it("keeps the existing Supabase forms and action behavior available", async () => {
    expect(renderToStaticMarkup(await SettingsPage())).toContain("editable-account-controls");
    expect(renderToStaticMarkup(await DataPage())).toContain("online-data-controls");
    const mock = mockDb();
    state.db = mock.db;
    expect((await exportMyData()).ok).toBe(true);
    expect(mock.getUser).toHaveBeenCalled();
    expect(mock.queries.some((query) => query.operations.some(([method]) => method === "insert"))).toBe(true);
  });
});
