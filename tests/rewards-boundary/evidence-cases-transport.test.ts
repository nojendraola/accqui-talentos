import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ headers: vi.fn(), admin: vi.fn(), credential: vi.fn(), fetch: vi.fn() }));
vi.mock("next/headers", () => ({ headers: runtime.headers }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: runtime.admin }));
vi.mock("@/lib/rewards/api-credential", async (original) => ({ ...await original<typeof import("@/lib/rewards/api-credential")>(), rewardsApiBearerCredential: runtime.credential }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: runtime.fetch }));
import { createEvidenceCasesTransport, evidenceCasesEnabled, evidenceCasesTransport, requireCaseActionOrigin } from "@/lib/rewards/evidence-cases-transport";
import { challenge, privacy, event, mutation, transition, memberId, evidenceId, caseId, requestId, date } from "./evidence-cases-fixtures";
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function setup() {
  const deps = { enabled: vi.fn(() => true), credential: vi.fn(async () => "synthetic-server-token"), origin: () => "https://service.test", actionOrigin: vi.fn(async () => {}), fetch: vi.fn() };
  return { deps, transport: createEvidenceCasesTransport(deps) };
}
beforeEach(() => { vi.resetAllMocks(); runtime.headers.mockResolvedValue(new Headers({ origin: "https://web.test", host: "web.test", "sec-fetch-site": "same-origin" })); runtime.credential.mockResolvedValue("synthetic-server-token"); });
afterEach(() => vi.unstubAllEnvs());
describe("private GCP case transport (mocked, no cloud calls)", () => {
  it("requires exact default-off flags and Rewards product scope", () => {
    const env = { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", REWARDS_PRIVACY_CASES_ENABLED: "true", REWARDS_RENT_CHALLENGES_ENABLED: "true" };
    expect(evidenceCasesEnabled("privacy", false, env)).toBe(true); expect(evidenceCasesEnabled("challenge", false, env)).toBe(true);
    expect(evidenceCasesEnabled("privacy", true, env)).toBe(false);
    expect(evidenceCasesEnabled("privacy", false, { ...env, REWARDS_PRIVACY_CASES_ENABLED: "TRUE" })).toBe(false);
    expect(evidenceCasesEnabled("privacy", false, { ...env, ACCQUI_PRODUCT_SURFACE: "careers" })).toBe(false);
    expect(evidenceCasesEnabled("challenge", false, {})).toBe(false);
  });
  it("does not authenticate or dispatch while disabled", async () => {
    const { deps, transport } = setup(); deps.enabled.mockReturnValue(false);
    await expect(transport.listPrivacy()).rejects.toMatchObject({ code: "disabled" }); await expect(transport.mutate(mutation)).rejects.toMatchObject({ code: "disabled" });
    expect(deps.fetch).not.toHaveBeenCalled(); expect(deps.credential).not.toHaveBeenCalled();
  });
  it("propagates only the strict member DTO with stable X-Request-Id and no-store", async () => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response({ item: privacy }, 201));
    expect(await transport.mutate(mutation)).toEqual(privacy);
    const [url, init] = deps.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://service.test/v1/privacy-cases"); expect(init).toMatchObject({ cache: "no-store", redirect: "error", method: "POST" });
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer synthetic-server-token"); expect(new Headers(init.headers).get("x-request-id")).toBe(requestId);
    expect(JSON.parse(String(init.body))).toEqual({ evidenceId, category: "objection", requestReference: privacy.requestReference });
    expect(deps.credential).toHaveBeenCalledWith(false); expect(deps.actionOrigin).toHaveBeenCalledOnce();
  });
  it("uses only exact-member privacy lists and bound details", async () => {
    const { deps, transport } = setup(); const { events: _events, ...summary } = privacy; void _events;
    deps.fetch.mockResolvedValue(response({ items: [summary] })); expect((await transport.listPrivacy(memberId)).items).toHaveLength(1);
    expect(deps.fetch.mock.calls[0][0]).toBe(`https://service.test/v1/web/admin/ops/privacy-cases?limit=25&memberId=${memberId}`);
    deps.fetch.mockResolvedValue(response({ item: { ...privacy, memberId: requestId } }));
    await expect(transport.readPrivacy(evidenceId, caseId, memberId)).rejects.toMatchObject({ code: "unavailable" });
    await expect(transport.listPrivacy("*" )).rejects.toMatchObject({ code: "invalid" });
  });
  it("bounds challenge queue and accepts only UUID cursors", async () => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response({ items: [challenge], nextCursor: caseId }));
    expect((await transport.listChallenges(true, caseId)).nextCursor).toBe(caseId);
    expect(deps.fetch.mock.calls[0][0]).toBe(`https://service.test/v1/web/admin/ops/rent-challenges?limit=25&cursor=${caseId}`);
    deps.fetch.mockResolvedValue(response({ items: Array(26).fill(challenge) })); await expect(transport.listChallenges()).rejects.toMatchObject({ code: "unavailable" });
    await expect(transport.listChallenges(true, "../all")).rejects.toMatchObject({ code: "invalid" });
  });
  it("requires a matching privacy event acknowledgement, including a superseded replay", async () => {
    const { deps, transport } = setup();
    const assess = { operation: "privacy_assessment", requestId, memberId, evidenceId, caseId, expectedRevision: 0, decision: event.action, category: event.category, reasonCode: event.reasonCode, reasonReference: event.reasonReference, requestReference: event.requestReference };
    const second = { ...event, id: caseId, revision: 2, expectedRevision: 1, requestId: caseId, action: "appeal_requested", category: null, reasonCode: null, reasonReference: null, operatorRef: null };
    deps.fetch.mockResolvedValue(response({ item: { ...privacy, revision: 2, status: "appeal_requested", events: [event, second] } }));
    expect((await transport.mutate(assess)).id).toBe(caseId);
    deps.fetch.mockResolvedValue(response({ item: privacy })); await expect(transport.mutate(assess)).rejects.toMatchObject({ code: "unavailable" });
  });
  it("rejects known-stale rent views, strips advisory timestamp and lets unchanged retries reach API", async () => {
    const { deps, transport } = setup(); const next = { ...challenge, state: "triaged", latestExplanation: transition.explanation, updatedAt: "2026-10-01T12:01:00.000Z" };
    deps.fetch.mockResolvedValue(response({ item: next })); await expect(transport.mutate(transition)).rejects.toMatchObject({ code: "conflict" }); expect(deps.fetch).toHaveBeenCalledTimes(1);
    deps.fetch.mockClear(); deps.fetch.mockResolvedValueOnce(response({ item: challenge })).mockResolvedValueOnce(response({ item: next }));
    await transport.mutate(transition); expect(JSON.parse(String((deps.fetch.mock.calls[1][1] as RequestInit).body))).toEqual({ action: "triage", explanation: transition.explanation });
    deps.fetch.mockClear(); deps.fetch.mockResolvedValue(response({ item: next })); await transport.mutate(transition, true); expect(deps.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([[400, "invalid"], [401, "forbidden"], [403, "forbidden"], [404, "missing"], [409, "conflict"], [503, "unavailable"], [202, "unavailable"]])("maps HTTP %s without exposing diagnostics or claiming success", async (status, code) => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response({ private: "database diagnostic" }, Number(status))); await expect(transport.mutate(mutation)).rejects.toMatchObject({ code, message: "The case service could not confirm this request." });
  });
  it("rejects malformed, expanded, oversized, non-JSON and stalled payloads", async () => {
    const { deps, transport } = setup();
    for (const reply of [response({ item: { ...privacy, storagePath: "private" } }, 201), response({ item: { ...privacy, evidenceId: memberId } }, 201), new Response("x".repeat(256001), { status: 201, headers: { "content-type": "application/json" } }), new Response("<html>", { status: 201 }), new Response("{", { status: 201, headers: { "content-type": "application/json" } })]) {
      deps.fetch.mockResolvedValue(reply); await expect(transport.mutate(mutation)).rejects.toMatchObject({ code: "unavailable" });
    }
    const controller = new AbortController(); const stalled = createEvidenceCasesTransport({ ...deps, signal: () => controller.signal });
    deps.fetch.mockResolvedValue(new Response(new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { return new Promise(() => {}); } }), { status: 201, headers: { "content-type": "application/json" } }));
    const pending = stalled.mutate(mutation); await vi.waitFor(() => expect(deps.credential).toHaveBeenCalled()); controller.abort(); await expect(pending).rejects.toMatchObject({ code: "unavailable" });
  });
  it.each<Record<string, string>>([{ origin: "https://evil.test", host: "web.test" }, { host: "web.test" }, { origin: "https://web.test", host: "web.test", "sec-fetch-site": "cross-site" }, { origin: "https://web.test", host: "web.test", "x-forwarded-proto": "http" }])("refuses cross-origin actions", async (headers) => { runtime.headers.mockResolvedValue(new Headers(headers)); await expect(requireCaseActionOrigin()).rejects.toMatchObject({ code: "origin" }); });
  it("checks fresh super-admin authority on every deployed admin mutation and never sends browser authority", async () => {
    for (const [key, value] of Object.entries({ ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", REWARDS_PRIVACY_CASES_ENABLED: "true", REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true", REWARDS_API_BASE_URL: "https://service.test" })) vi.stubEnv(key, value);
    const assess = { operation: "privacy_assessment", requestId, memberId, evidenceId, caseId, expectedRevision: 0, decision: event.action, category: event.category, reasonCode: event.reasonCode, reasonReference: event.reasonReference, requestReference: event.requestReference };
    runtime.fetch.mockImplementation(async () => response({ item: { ...privacy, revision: 1, status: event.action, events: [event] } }));
    await evidenceCasesTransport.mutate(assess); await evidenceCasesTransport.mutate(assess); expect(runtime.admin).toHaveBeenCalledTimes(2);
    runtime.admin.mockRejectedValue(new Error("private authority")); await expect(evidenceCasesTransport.mutate(assess)).rejects.toMatchObject({ code: "forbidden" }); expect(runtime.fetch).toHaveBeenCalledTimes(2);
    expect(date).toMatch(/Z$/);
  });
});
