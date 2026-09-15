// Mocked server boundary checks; these do not prove deployed RLS policies.
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ server: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mock.server }));
import { getOwnPartnerAccess, getAdminPartnerAccessSummary } from "@/lib/rewards/partner-access";

function fixture({ user = { id: "user-a", is_anonymous: false, user_metadata: { role: "admin" } } as object | null, authError = null as object | null, role = "member", rows = [] as unknown[], queryError = null as object | null, count = 0 as number | null } = {}) {
  const query = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn(), then: vi.fn() };
  query.select.mockReturnValue(query); query.eq.mockReturnValue(query); query.order.mockReturnValue(query);
  query.limit.mockResolvedValue({ data: rows, error: queryError });
  query.maybeSingle.mockResolvedValue({ data: { role }, error: queryError });
  query.then.mockImplementation((resolve) => Promise.resolve({ count, error: queryError }).then(resolve));
  const from = vi.fn().mockReturnValue(query);
  mock.server.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: authError }) }, from });
  return { query, from };
}
const row = { id: "00000000-0000-4000-8000-000000000001", partner_id: "00000000-0000-4000-8000-000000000002", role: "owner", status: "active" };
beforeEach(() => vi.resetAllMocks());
describe("partner access read boundary", () => {
  it("does not query assignments without a verified user", async () => {
    const f = fixture({ user: null }); expect(await getOwnPartnerAccess()).toEqual({ state: "unauthenticated" }); expect(f.from).not.toHaveBeenCalled();
  });
  it("rejects a getUser error even if a user object is returned", async () => {
    const f = fixture({ authError: {} }); expect(await getOwnPartnerAccess()).toEqual({ state: "unauthenticated" }); expect(f.from).not.toHaveBeenCalled();
  });
  it("rejects anonymous identities", async () => {
    fixture({ user: { id: "anonymous", is_anonymous: true } }); expect(await getOwnPartnerAccess()).toEqual({ state: "unauthenticated" });
  });
  it("explicitly restricts reads to the caller and selects no personal fields", async () => {
    const f = fixture({ rows: [row] }); expect(await getOwnPartnerAccess()).toEqual({ state: "ready", assignments: [row], hasMore: false });
    expect(f.query.eq).toHaveBeenCalledWith("user_id", "user-a"); expect(f.query.select).toHaveBeenCalledWith("id, partner_id, role, status");
  });
  it.each(["invited", "suspended", "revoked"])("reports %s without granting operations", async (status) => {
    fixture({ rows: [{ ...row, status }] }); expect(await getOwnPartnerAccess()).toEqual({ state: "ready", assignments: [{ ...row, status }], hasMore: false });
  });
  it("marks truncation instead of pretending the list is complete", async () => {
    fixture({ rows: Array.from({ length: 101 }, () => row) }); const result = await getOwnPartnerAccess();
    expect(result.state).toBe("ready"); if (result.state === "ready") { expect(result.hasMore).toBe(true); expect(result.assignments).toHaveLength(100); }
  });
  it("does not replace query failures with empty access", async () => {
    fixture({ queryError: {} }); expect(await getOwnPartnerAccess()).toEqual({ state: "unavailable" });
  });
  it("rejects malformed records", async () => {
    fixture({ rows: [{ ...row, role: "super_admin" }] }); expect(await getOwnPartnerAccess()).toEqual({ state: "unavailable" });
  });
  it("ignores forged admin metadata", async () => {
    const f = fixture(); expect(await getAdminPartnerAccessSummary()).toEqual({ state: "forbidden" }); expect(f.from).toHaveBeenCalledTimes(1);
  });
  it.each(["admin", "super_admin"])("reads exact status counts for database %s", async (role) => {
    const f = fixture({ role, count: 2 }); const result = await getAdminPartnerAccessSummary();
    expect(result).toEqual({ state: "ready", counts: ["invited", "active", "suspended", "revoked"].map(status => ({ status, count: 2 })) });
    expect(f.query.eq).toHaveBeenCalledWith("id", "user-a"); expect(f.query.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
  });
  it("does not substitute zero for an unavailable count", async () => {
    fixture({ role: "admin", count: null }); expect(await getAdminPartnerAccessSummary()).toEqual({ state: "unavailable" });
  });
  it("fails closed on connection errors", async () => {
    mock.server.mockRejectedValue(new Error("unavailable")); expect(await getOwnPartnerAccess()).toEqual({ state: "unavailable" }); expect(await getAdminPartnerAccessSummary()).toEqual({ state: "unavailable" });
  });
});
