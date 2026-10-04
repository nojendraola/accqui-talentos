import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({enabled:vi.fn(),mutate:vi.fn(),revalidate:vi.fn()}));
vi.mock("@/lib/rewards/evidence-holds",async(original)=>({...await original<typeof import("@/lib/rewards/evidence-holds")>(), evidenceHoldsEnabled:mocks.enabled, mutateEvidenceHold:mocks.mutate}));
vi.mock("next/cache",()=>({revalidatePath:mocks.revalidate}));
import { evidenceHoldAction } from "@/app/admin/rewards/evidence-holds/actions";
import { EvidenceHoldTransportError } from "@/lib/rewards/evidence-holds";
import type { EvidenceHoldActionState } from "@/lib/rewards/evidence-holds-contract";
const requestId="00000000-0000-4000-8000-000000000003", memberId="00000000-0000-4000-8000-000000000001",evidenceId="00000000-0000-4000-8000-000000000002";
const initial:EvidenceHoldActionState={status:"idle",message:"",requestId};
function form(overrides:Record<string,string>={}) { const data=new FormData(); for(const [key,value]of Object.entries({operation:"place",memberId,evidenceId,requestId,reason:"dispute",caseRef:"CASE-001",reviewAt:"2027-01-01T10:00",...overrides}))data.set(key,value); return data; }
beforeEach(()=>{vi.resetAllMocks();mocks.enabled.mockReturnValue(true);mocks.mutate.mockResolvedValue({status:"placed"});});
afterEach(()=>vi.unstubAllEnvs());
describe("evidence holds actions",()=>{
  const invalidPrevious:unknown[]=[null,[],{},"private SQL credential",{...initial,requestId:"private payload"},{...initial,owner:"forged"},
    {...initial,status:"unknown"},{...initial,uncertain:"private-value"},{...initial,message:"private-message".repeat(100)},
    {...initial,submitted:{operation:"release",memberId,evidenceId,holdId:requestId,requestId,owner:"private-owner"}},
    {...initial,submitted:{operation:"place",memberId,evidenceId,requestId,reason:"dispute",caseRef:"CASE-001",reviewAt:`2027-01-01T10:00:00.${"0".repeat(3000)}Z`}},
  ];
  it.each(invalidPrevious)("sanitises malformed/oversized previous state without a mutation",async(previous)=>{
    const result=await evidenceHoldAction(previous,form());
    expect(result).toEqual({status:"failed",message:"Refresh this workspace before submitting a hold request.",requestId:expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)});
    expect(result.requestId).not.toBe(requestId);expect(JSON.stringify(result)).not.toContain("private");expect(result).not.toHaveProperty("submitted");expect(result).not.toHaveProperty("uncertain");
    expect(mocks.enabled).not.toHaveBeenCalled();expect(mocks.mutate).not.toHaveBeenCalled();expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each(invalidPrevious)("sanitises malformed previous state even while controls are disabled",async(previous)=>{
    mocks.enabled.mockReturnValue(false);const result=await evidenceHoldAction(previous,form());
    expect(result).toMatchObject({status:"failed",message:"Refresh this workspace before submitting a hold request."});
    expect(result.requestId).not.toBe(requestId);expect(JSON.stringify(result)).not.toContain("private");expect(result).not.toHaveProperty("submitted");
    expect(mocks.enabled).not.toHaveBeenCalled();expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("never echoes a bounded caller-provided previous message on disabled refusal",async()=>{
    mocks.enabled.mockReturnValue(false);const result=await evidenceHoldAction({...initial,message:"private caller message"},form());
    expect(result.requestId).toBe(requestId);expect(result.message).toContain("switched off");expect(JSON.stringify(result)).not.toContain("private caller message");expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("defaults off without calling the authoritative mutation",async()=>{mocks.enabled.mockReturnValue(false);expect(await evidenceHoldAction(initial,form())).toMatchObject({status:"failed"});expect(mocks.mutate).not.toHaveBeenCalled();});
  it("sends only bounded validated references and a UTC review instant",async()=>{expect(await evidenceHoldAction(initial,form())).toMatchObject({status:"done"});expect(mocks.mutate).toHaveBeenCalledWith({operation:"place",memberId,evidenceId,requestId,reason:"dispute",caseRef:"CASE-001",reviewAt:"2027-01-01T10:00:00.000Z"});expect(mocks.revalidate).toHaveBeenCalledWith("/admin/rewards/evidence-holds");});
  it.each<Record<string,string>>([{owner:"forged"},{objectName:"private"},{reviewAt:"2020-01-01T00:00"},{requestId:"00000000-0000-4000-8000-000000000004"},{caseRef:"person@example.test"}])("rejects invalid and authority-bearing fields",async(overrides)=>{expect(await evidenceHoldAction(initial,form(overrides))).toMatchObject({status:"failed"});expect(mocks.mutate).not.toHaveBeenCalled();});
  it("refuses repeated fields",async()=>{const data=form();data.append("memberId",memberId);expect(await evidenceHoldAction(initial,data)).toMatchObject({status:"failed"});expect(mocks.mutate).not.toHaveBeenCalled();});
  it("requires explicit release confirmation",async()=>{const data=new FormData();for(const[k,v]of Object.entries({operation:"release",memberId,evidenceId,requestId,holdId:requestId}))data.set(k,v);expect(await evidenceHoldAction(initial,data)).toMatchObject({status:"failed"});expect(mocks.mutate).not.toHaveBeenCalled();data.set("confirmRelease","release");expect(await evidenceHoldAction(initial,data)).toMatchObject({status:"done",message:expect.stringContaining("does not delete")});});
  it("retains request and payload on unknown outcomes and refuses changed retry",async()=>{mocks.mutate.mockRejectedValue(new Error("private SQL credential"));const result=await evidenceHoldAction(initial,form());expect(result).toMatchObject({status:"failed",requestId,uncertain:true});expect(JSON.stringify(result)).not.toContain("private SQL");expect(mocks.revalidate).not.toHaveBeenCalled();mocks.mutate.mockClear();expect(await evidenceHoldAction(result,form({caseRef:"CASE-002"}))).toMatchObject({status:"failed",uncertain:true});expect(mocks.mutate).not.toHaveBeenCalled();mocks.mutate.mockResolvedValue({status:"replayed"});expect(await evidenceHoldAction(result,form())).toMatchObject({status:"done"});});
  it("allows only an identical uncertain replay even when its original review date is now past",async()=>{const submitted={operation:"place"as const,memberId,evidenceId,requestId,reason:"dispute"as const,caseRef:"CASE-001",reviewAt:"2020-01-01T10:00:00.000Z"};expect(await evidenceHoldAction({...initial,uncertain:true,submitted},form({reviewAt:"2020-01-01T10:00"}))).toMatchObject({status:"done"});expect(mocks.mutate).toHaveBeenCalledWith(submitted);});
  it.each(["origin","forbidden","disabled","conflict","missing"]as const)("does not claim success after %s",async(code)=>{mocks.mutate.mockRejectedValue(new EvidenceHoldTransportError(code));expect(await evidenceHoldAction(initial,form())).toMatchObject({status:"failed",requestId});expect(mocks.revalidate).not.toHaveBeenCalled();});
});
