import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), fetch: vi.fn(), headers: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: mocks.fetch }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
import { createEvidenceHoldsTransport, evidenceHoldsEnabled, listEvidenceHolds, mutateEvidenceHold, EvidenceHoldTransportError } from "@/lib/rewards/evidence-holds";
import { evidenceHoldState, evidenceHoldsListSchema } from "@/lib/rewards/evidence-holds-contract";

const memberId = "00000000-0000-4000-8000-000000000001", evidenceId = "00000000-0000-4000-8000-000000000002", requestId = "00000000-0000-4000-8000-000000000003";
const hold = { id: requestId, memberId, evidenceId, reason: "dispute" as const, owner: "actor:opaque", caseRef: "CASE-001", createdAt: "2026-10-02T10:00:00.000Z", reviewAt: "2026-10-10T10:00:00.000Z", releasedAt: null };
const place = { operation: "place" as const, memberId, evidenceId, requestId, reason: hold.reason, caseRef: hold.caseRef, reviewAt: hold.reviewAt };
const serviceHold = { ...hold, status: "active", overdueReview: false };
const approved = { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", REWARDS_EVIDENCE_HOLDS_ENABLED: "true", REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true" };
function testTransport() {
  const dependency = { enabled: vi.fn(() => true), credential: vi.fn(async () => "server-session"), origin: () => "https://api.example.test", actionOrigin: vi.fn(async () => {}), fetch: vi.fn<typeof fetch>(async (_input,init) => Response.json(init?.method === "POST" ? { ok: true } : { holds: [serviceHold] })) };
  return { dependency, transport: createEvidenceHoldsTransport(dependency) };
}
beforeEach(() => { vi.resetAllMocks(); for (const [key,value] of Object.entries(approved)) vi.stubEnv(key,value); vi.stubEnv("REWARDS_API_BASE_URL", "https://api.example.test"); mocks.authorize.mockResolvedValue({ role: "super_admin" }); mocks.credential.mockResolvedValue("live-private-session"); mocks.headers.mockResolvedValue(new Headers({ origin: "https://rewards.example.test", host: "rewards.example.test", "sec-fetch-site": "same-origin" })); mocks.fetch.mockImplementation(async (_input:unknown,init:RequestInit) => Response.json(init?.method === "POST" ? { ok: true } : { holds: [serviceHold] })); });
afterEach(() => vi.unstubAllEnvs());
describe("evidence holds private transport (mocked boundary, not hosted authorisation)", () => {
  it("defaults off and requires both exact Rewards surfaces and exact switches", () => {
    expect(evidenceHoldsEnabled({})).toBe(false); expect(evidenceHoldsEnabled(approved)).toBe(true);
    for (const key of Object.keys(approved)) for (const value of [undefined,"false","TRUE"," true ","careers"]) expect(evidenceHoldsEnabled({ ...approved, [key]:value })).toBe(false);
  });
  it("does not authenticate or fetch while disabled", async () => {
    vi.stubEnv("REWARDS_EVIDENCE_HOLDS_ENABLED","false"); await expect(listEvidenceHolds()).rejects.toMatchObject({ code:"disabled" }); await expect(mutateEvidenceHold(place)).rejects.toMatchObject({ code:"disabled" });
    expect(mocks.authorize).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("rechecks current exact Super Admin authority and credential on every operation", async () => {
    await mutateEvidenceHold(place); await mutateEvidenceHold(place); expect(mocks.authorize).toHaveBeenCalledTimes(2); expect(mocks.credential).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[0][1]).toMatchObject({ headers: { authorization:"Bearer live-private-session", "x-request-id":requestId }, cache:"no-store", redirect:"error" });
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({ reason:"dispute", caseRef:"CASE-001", reviewAt:hold.reviewAt });
  });
  it("cannot read or write without Super Admin authority", async () => {
    mocks.authorize.mockRejectedValue(new Error("private grant denial")); await expect(listEvidenceHolds()).rejects.toMatchObject({ code:"forbidden" }); await expect(mutateEvidenceHold(place)).rejects.toMatchObject({ code:"forbidden" }); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each<Record<string,string>>([{ origin:"https://other.example",host:"rewards.example.test" },{ host:"rewards.example.test" },{ origin:"https://rewards.example.test",host:"rewards.example.test","sec-fetch-site":"cross-site" },{ origin:"https://rewards.example.test",host:"rewards.example.test","x-forwarded-proto":"http" }])("refuses cross-origin or missing provenance before auth %j", async (header) => {
    mocks.headers.mockResolvedValue(new Headers(header)); await expect(mutateEvidenceHold(place)).rejects.toMatchObject({ code:"origin" }); expect(mocks.authorize).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each([{ ...place, owner:"forged" },{ ...place, objectName:"private/object" },{ ...place, memberId:"../../private" },{ ...place, reason:"other" },{ ...place, reviewAt:"unparseable" },{ ...place, caseRef:"person@example.test" }])("strictly refuses forged or unsafe input", async (input) => {
    const {dependency,transport}=testTransport(); await expect(transport.mutate(input)).rejects.toMatchObject({ code:"invalid" }); expect(dependency.actionOrigin).not.toHaveBeenCalled(); expect(dependency.fetch).not.toHaveBeenCalled();
  });
  it("rechecks the gate after authentication", async () => {
    const {dependency,transport}=testTransport(); dependency.enabled.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false); await expect(transport.mutate(place)).rejects.toMatchObject({ code:"disabled" }); expect(dependency.fetch).not.toHaveBeenCalled();
  });
  it.each([0,101,NaN,1.5])("bounds list limit %s before fetching", async (limit) => { const {dependency,transport}=testTransport(); await expect(transport.list(limit)).rejects.toMatchObject({ code:"invalid" }); expect(dependency.fetch).not.toHaveBeenCalled(); });
  it("reads a strict minimal bounded queue", async () => { const {dependency,transport}=testTransport(); dependency.fetch.mockResolvedValue(Response.json({ holds:[serviceHold] })); expect(await transport.list(25)).toEqual({ holds:[hold],hasMore:false }); expect(dependency.fetch.mock.calls[0][0]).toBe("https://api.example.test/v1/web/admin/ops/evidence-holds?limit=25"); });
  it.each([{ holds:[{ ...hold,objectName:"secret" }],hasMore:false },{ holds:[hold],hasMore:false,token:"secret" },{ holds:[{...hold,reviewAt:"bad"}],hasMore:false }])("rejects expanded/malformed records without leaking raw payload", async (body) => { const {dependency,transport}=testTransport(); dependency.fetch.mockResolvedValue(Response.json(body)); await expect(transport.list()).rejects.toMatchObject({ code:"unavailable",message:"The evidence hold operation could not be confirmed." }); });
  it("rejects oversized or non-json responses", async () => { const {dependency,transport}=testTransport(); dependency.fetch.mockResolvedValue(Response.json({ data:"x".repeat(128001) })); await expect(transport.list()).rejects.toMatchObject({ code:"unavailable" }); dependency.fetch.mockResolvedValue(new Response("private SDK error")); await expect(transport.list()).rejects.toMatchObject({ code:"unavailable" }); });
  it("bounds a stalled response by the request signal even if stream cancellation never resolves", async () => {
    const controller=new AbortController(); const cancel=vi.fn(()=>new Promise<void>(()=>{}));
    const body=new ReadableStream<Uint8Array>({pull(){return new Promise<void>(()=>{});},cancel});
    const {dependency}=testTransport(); dependency.fetch.mockResolvedValue(new Response(body,{headers:{"content-type":"application/json"}}));
    const transport=createEvidenceHoldsTransport({...dependency,requestSignal:()=>controller.signal});
    const result=transport.list(); const checked=expect(result).rejects.toMatchObject({code:"unavailable"});
    await new Promise((resolve)=>setTimeout(resolve,0)); controller.abort(); await checked; expect(cancel).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(false);
  });
  it("releases the stream reader after a successful bounded read",async()=>{const response=Response.json({holds:[serviceHold]});const {dependency,transport}=testTransport();dependency.fetch.mockResolvedValue(response);await transport.list();expect(response.body?.locked).toBe(false);});
  it.each([401,403,404,409,500,503])("sanitises HTTP %s failures", async (status) => { const {dependency,transport}=testTransport(); dependency.fetch.mockResolvedValue(new Response("private SQL credential",{status})); await expect(transport.list()).rejects.toBeInstanceOf(EvidenceHoldTransportError); });
  it("distinguishes the explicit operations gate from a service 503 for reads and writes", async () => {
    for (const [body, code] of [[{ code: "web_operations_unavailable" }, "disabled"], [{ code: "database_unavailable" }, "unavailable"], [{}, "unavailable"]] as const) {
      const {dependency,transport}=testTransport(); dependency.fetch.mockImplementation(async () => Response.json(body, {status:503}));
      await expect(transport.list()).rejects.toMatchObject({code});
      await expect(transport.mutate(place)).rejects.toMatchObject({code});
    }
  });
  it.each([{ok:false},{ok:true,hold:serviceHold},{status:"placed",hold:serviceHold}])("refuses invented or expanded mutation acknowledgements", async (body) => { const {dependency,transport}=testTransport(); dependency.fetch.mockResolvedValue(Response.json(body)); await expect(transport.mutate(place)).rejects.toMatchObject({code:"unavailable"}); });
  it("sends only empty release body and accepts only the authoritative acknowledgement", async () => { const {dependency,transport}=testTransport(); const release={operation:"release",memberId,evidenceId,holdId:requestId,requestId:"00000000-0000-4000-8000-000000000004"}; expect(await transport.mutate(release)).toEqual({ok:true}); expect(dependency.fetch.mock.calls[0][0]).toContain(`/${memberId}/${evidenceId}/${requestId}/release`); expect(dependency.fetch.mock.calls[0][1]).toMatchObject({ body:"{}",method:"POST" }); expect(dependency.fetch).toHaveBeenCalledTimes(1); });
  it("reviews only the exact unreleased hold", async () => { const {transport}=testTransport(); await transport.mutate({operation:"review",memberId,evidenceId,holdId:requestId,requestId:"00000000-0000-4000-8000-000000000004",reviewAt:hold.reviewAt}); });
  it("does not invent a returned hold or queue state from the minimal acknowledgement", async () => { const {dependency,transport}=testTransport(); expect(await transport.mutate(place)).toEqual({ok:true}); expect(dependency.fetch).toHaveBeenCalledTimes(1); });
  it("keeps overdue holds active, and records released independently of review date", () => { expect(evidenceHoldState(hold,Date.parse("2026-10-11T00:00:00Z"))).toBe("overdue"); expect(evidenceHoldState({...hold,releasedAt:"2026-10-12T00:00:00Z"},Date.parse("2026-10-13T00:00:00Z"))).toBe("released"); expect(evidenceHoldsListSchema.safeParse({holds:Array(101).fill(hold),hasMore:true}).success).toBe(false); });
});
