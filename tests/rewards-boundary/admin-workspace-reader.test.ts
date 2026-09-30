// Mocked server-reader boundaries only. No live Auth, IAM, API, SQL, RLS or
// browser verification; React request-cache behavior is outside this runner.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(), bearer: vi.fn(), fetch: vi.fn(), supabaseImport: vi.fn(),
}));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.guard }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.bearer }));
vi.mock("@/lib/supabase/admin", () => {
  mocks.supabaseImport();
  throw new Error("A workspace reader must not load a Supabase fallback");
});
vi.mock("@/lib/supabase/server", () => {
  mocks.supabaseImport();
  throw new Error("A workspace reader must not load a Supabase fallback");
});

import { getWorkspaceSummary, listWorkspaceRecords, readWorkspace } from "@/lib/rewards/admin-workspace";
import {
  WORKSPACE_STATUSES, workspaceQuery, workspaceSummarySchema,
  type WorkspaceResource,
} from "@/lib/rewards/admin-workspace-contract";

const token = "synthetic-workspace-bearer-for-unit-tests";
const memberId = "00000000-0000-4000-8000-000000000001";
const recordId = "00000000-0000-4000-8000-000000000002";
const timestamp = "2026-09-30T12:00:00.000Z";
const summaryPath = "/v1/web/admin/ops/workspace/summary";
const resources = Object.keys(WORKSPACE_STATUSES) as WorkspaceResource[];
const records = {
  members: { id: memberId, status: "active", joinedAt: timestamp,
    balances: { confirmedPoints: "9007199254740993", pendingPoints: "0", availablePoints: "9007199254740993" } },
  rent: { id: recordId, memberId, status: "processing", rentalMonth: "2026-09",
    amountPence: 72550, currency: "GBP", submittedAt: timestamp },
  ledger: { id: recordId, memberId, eventType: "rent_earn", status: "confirmed",
    deltaPoints: -725, rentalMonth: null, createdAt: timestamp },
  redemptions: { id: recordId, memberId, offerId: recordId, partnerId: memberId,
    status: "reserved", pointsCost: 500, reservedAt: timestamp, redeemedAt: null },
};

function summary() {
  return {
    counts: {
      members: { active: "9007199254740993", suspended: "0", closed: "0" },
      rent: { processing: "1", verified: "0", more_information_required: "0", duplicate: "0", not_eligible: "0", technical_failure: "0" },
      ledger: { pending: "0", confirmed: "1", reversed: "0" },
      redemptions: { reserved: "1", revealed: "0", redeemed: "0", released: "0", expired: "0" },
    },
    capabilities: { manualRentReview: false, rentEvidenceDocumentRead: false },
  };
}

async function allReaders() {
  return Promise.all([
    readWorkspace(summaryPath, workspaceSummarySchema),
    listWorkspaceRecords("members", {}),
    getWorkspaceSummary(),
  ]);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.guard.mockResolvedValue({ userId: memberId, email: "", role: "super_admin" });
  mocks.bearer.mockResolvedValue(token);
  mocks.fetch.mockResolvedValue(Response.json(summary()));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("workspace reader authority boundary", () => {
  it.each([undefined, "false", "TRUE", "1", " true", "true ", ""])(
    "flag %s prevents every reader from authenticating or reaching a backend", async (flag) => {
      vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", flag);
      await expect(allReaders()).resolves.toEqual(Array(3).fill({ state: "disabled" }));
      expect(mocks.guard).not.toHaveBeenCalled();
      expect(mocks.bearer).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.supabaseImport).not.toHaveBeenCalled();
    },
  );

  it("development design preview cannot substitute for verified super-admin authority", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "true");
    mocks.guard.mockRejectedValue(new Error("private auth detail"));
    await expect(allReaders()).resolves.toEqual(Array(3).fill({ state: "forbidden" }));
    expect(mocks.bearer).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("credential failure remains forbidden without a network call or error disclosure", async () => {
    mocks.bearer.mockRejectedValue(new Error("private credential detail"));
    await expect(allReaders()).resolves.toEqual(Array(3).fill({ state: "forbidden" }));
    expect(mocks.guard).toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("verifies authority before obtaining a bearer and making a private server-side read", async () => {
    const result = await readWorkspace(summaryPath, workspaceSummarySchema);
    expect(result).toEqual({ state: "ready", data: summary() });
    expect(mocks.guard).toHaveBeenCalledOnce();
    expect(mocks.bearer).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.guard.mock.invocationCallOrder[0]).toBeLessThan(mocks.bearer.mock.invocationCallOrder[0]);
    expect(mocks.bearer.mock.invocationCallOrder[0]).toBeLessThan(mocks.fetch.mock.invocationCallOrder[0]);
    const [url, init] = mocks.fetch.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe(`https://rewards.example.test${summaryPath}`);
    expect(init).toMatchObject({
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store", redirect: "error",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(url.search).toBe("");
    expect(JSON.stringify(result)).not.toContain(token);
    expect(mocks.supabaseImport).not.toHaveBeenCalled();
  });

  it("retains the server-only build guard in the reader source", () => {
    // Vitest aliases server-only to a no-op; it cannot prove client build failure.
    const source = readFileSync(new URL("../../src/lib/rewards/admin-workspace.ts", import.meta.url), "utf8");
    expect(source).toMatch(/^import ["']server-only["'];/);
    expect(source).not.toMatch(/(?:from\s+|import\s*\()["'][^"']*supabase/);
  });

  it("keeps summary and list wrappers on the same private server-bearer transport", async () => {
    mocks.fetch.mockImplementation(async (url: URL) => Response.json(
      url.pathname.endsWith("/summary") ? summary() : { items: [] },
    ));
    const results = await allReaders();
    expect(results.map(({ state }) => state)).toEqual(["ready", "ready", "ready"]);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    for (const [url, init] of mocks.fetch.mock.calls as [URL, RequestInit][]) {
      expect(url.origin).toBe("https://rewards.example.test");
      expect(init).toMatchObject({
        cache: "no-store", redirect: "error",
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
    expect(JSON.stringify(results)).not.toContain(token);
    expect(mocks.supabaseImport).not.toHaveBeenCalled();
  });
});

describe("workspace reader failure states and response projection", () => {
  it.each([[401, "forbidden"], [403, "forbidden"], [503, "unavailable"], [404, "unavailable"], [500, "unavailable"], [302, "unavailable"]] as const)(
    "maps HTTP %i to %s without backend details or fallback reads", async (status, state) => {
      mocks.fetch.mockResolvedValue(new Response("private backend failure", { status }));
      await expect(readWorkspace(summaryPath, workspaceSummarySchema)).resolves.toEqual({ state });
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.supabaseImport).not.toHaveBeenCalled();
    },
  );

  it("distinguishes an explicit operations-off response from a database outage", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ code: "web_operations_unavailable" }, { status: 503 }));
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "disabled" });
    mocks.fetch.mockResolvedValue(Response.json({ code: "workspace_unavailable" }, { status: 503 }));
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "unavailable" });
  });

  it("does not turn transport errors into zero counts", async () => {
    mocks.fetch.mockRejectedValue(new Error("private transport detail"));
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "unavailable" });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.supabaseImport).not.toHaveBeenCalled();
  });

  it("rejects non-JSON success responses", async () => {
    mocks.fetch.mockResolvedValue(new Response("not-json", { status: 200 }));
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "unavailable" });
  });

  it.each([
    {}, { ...summary(), capabilities: undefined },
    { ...summary(), counts: { ...summary().counts, members: { active: 0, suspended: "0", closed: "0" } } },
    { ...summary(), counts: { ...summary().counts, ledger: { pending: "-1", confirmed: "0", reversed: "0" } } },
    { ...summary(), capabilities: { manualRentReview: "true", rentEvidenceDocumentRead: false } },
  ])("refuses malformed summaries instead of constructing totals", async (payload) => {
    mocks.fetch.mockResolvedValue(Response.json(payload));
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "unavailable" });
  });

  it("reads the actual summary endpoint and preserves large integer counts without rounding", async () => {
    const payload = { ...summary(), email: "private@example.test", credential: token };
    mocks.fetch.mockResolvedValue(Response.json(payload));
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "ready", data: summary() });
    expect(String(mocks.fetch.mock.calls[0][0])).toBe(`https://rewards.example.test${summaryPath}`);
  });

  it.each(resources)("reads and projects only the %s display contract", async (resource) => {
    mocks.fetch.mockResolvedValue(Response.json({
      items: [{ ...records[resource], email: "private@example.test", objectPath: "private/document", credential: token }],
      nextCursor: "opaque_cursor-1", internal: "private",
    }));
    await expect(listWorkspaceRecords(resource, {}, mocks.fetch)).resolves.toEqual({
      state: "ready", data: { items: [records[resource]], nextCursor: "opaque_cursor-1" },
    });
    expect(String(mocks.fetch.mock.calls[0][0])).toBe(`https://rewards.example.test/v1/web/admin/ops/workspace/${resource}?limit=25`);
  });

  it.each(resources)("rejects malformed %s records as a whole page", async (resource) => {
    mocks.fetch.mockResolvedValue(Response.json({ items: [records[resource], { ...records[resource], id: "invalid-id" }] }));
    await expect(listWorkspaceRecords(resource, {}, mocks.fetch)).resolves.toEqual({ state: "unavailable" });
  });

  it("distinguishes a validated empty list from unavailable data", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ items: [] }));
    await expect(listWorkspaceRecords("rent", {})).resolves.toEqual({ state: "ready", data: { items: [] } });
  });

  it("rejects oversized pages and malformed continuation cursors", async () => {
    for (const payload of [
      { items: Array(101).fill(records.members) },
      { items: [], nextCursor: "bad/cursor" },
      { items: [], nextCursor: "a".repeat(513) },
    ]) {
      mocks.fetch.mockResolvedValue(Response.json(payload));
      await expect(listWorkspaceRecords("members", {})).resolves.toEqual({ state: "unavailable" });
    }
  });
});

describe("workspace API origin validation", () => {
  it.each([undefined, "", "not-a-url", "https://user:password@rewards.example.test", "https://rewards.example.test?token=private", "https://rewards.example.test#private"])(
    "fails closed before fetch for invalid configured origin %s", async (origin) => {
      vi.stubEnv("REWARDS_API_BASE_URL", origin);
      await expect(getWorkspaceSummary()).resolves.toEqual({ state: "unavailable" });
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );

  it("refuses HTTP in a production runtime even when operations are enabled", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REWARDS_API_BASE_URL", "http://rewards.example.test");
    await expect(getWorkspaceSummary()).resolves.toEqual({ state: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("workspace query validation and bounded request construction", () => {
  it.each(resources)("accepts only the defined %s statuses and an exact UUID search", (resource) => {
    for (const status of WORKSPACE_STATUSES[resource]) {
      expect(workspaceQuery(resource, { status, search: memberId, cursor: "opaque_cursor-1" })).toEqual({ status, search: memberId, cursor: "opaque_cursor-1" });
    }
    expect(workspaceQuery(resource, { status: "unexpected" })).toBeNull();
  });

  it.each([
    { status: ["active", "closed"] }, { search: [memberId] }, { cursor: ["opaque"] },
    { search: "private@example.test" }, { search: `${memberId}&limit=1000` },
    { search: "' OR 1=1 --" }, { cursor: "".padEnd(513, "a") },
    { cursor: "opaque/other" }, { cursor: "opaque?limit=1000" },
  ])("rejects ambiguous or invalid query input %j", (input) => {
    expect(workspaceQuery("members", input)).toBeNull();
  });

  it("omits empty query values and never accepts a client-chosen page limit", async () => {
    const query = workspaceQuery("members", { status: "", search: "", cursor: "", limit: "100000" });
    expect(query).toEqual({});
    mocks.fetch.mockResolvedValue(Response.json({ items: [] }));
    await listWorkspaceRecords("members", query!, mocks.fetch);
    expect(new URL(String(mocks.fetch.mock.calls[0][0])).searchParams.get("limit")).toBe("25");
  });

  it("forwards validated filters only as bounded query parameters", async () => {
    const query = workspaceQuery("members", {
      status: "active", search: memberId, cursor: "opaque_cursor-1", role: "super_admin", memberId: recordId,
    });
    expect(query).toEqual({ status: "active", search: memberId, cursor: "opaque_cursor-1" });
    mocks.fetch.mockResolvedValue(Response.json({ items: [] }));
    await listWorkspaceRecords("members", query!, mocks.fetch);
    const url = new URL(String(mocks.fetch.mock.calls[0][0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: "25", status: "active", search: memberId, cursor: "opaque_cursor-1",
    });
  });
});
