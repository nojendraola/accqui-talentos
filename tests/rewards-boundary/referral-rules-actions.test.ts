import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const deps = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), headers: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: deps.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: deps.credential }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: deps.fetch }));
vi.mock("next/headers", () => ({ headers: deps.headers }));
import { createReferralRuleVersion, previewReferralQualification } from "@/app/admin/rewards/referral-rules/actions";
import { actor, environment, pair, preview, requestId, ruleInput, rules } from "./referral-rules-fixture";
beforeEach(() => {
  vi.resetAllMocks(); for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
  deps.authorize.mockResolvedValue(actor); deps.credential.mockResolvedValue("synthetic-gcp-session");
  deps.headers.mockResolvedValue(new Headers({ origin: "https://rewards.example.test", host: "rewards.example.test", "sec-fetch-site": "same-origin" }));
  deps.fetch.mockImplementation(async (url: string) => Response.json(url.endsWith("/preview") ? preview : rules, { status: url.endsWith("/versions") ? 201 : 200 }));
});
afterEach(() => vi.unstubAllEnvs());
describe("exported referral server actions, no hosted calls", () => {
  it("confirmed version and exact replay use the same UUID/body with fresh authority and no award claim", async () => {
    const first = await createReferralRuleVersion(ruleInput, requestId, true), retry = await createReferralRuleVersion(ruleInput, requestId, true);
    expect(first).toMatchObject({ status: "saved", rules, message: "Version 1 recorded. No points were awarded; the award engine remains unavailable." });
    expect(retry).toMatchObject({ status: "saved", rules });
    if (first.status === "saved") { expect(first.nextRequestId).toMatch(/^[0-9a-f-]{36}$/); expect(first.nextRequestId).not.toBe(requestId); }
    expect(deps.authorize).toHaveBeenCalledTimes(2); expect(deps.credential).toHaveBeenCalledTimes(2);
    expect(deps.fetch.mock.calls[0]![1].body).toBe(deps.fetch.mock.calls[1]![1].body);
    expect(deps.fetch.mock.calls[0]![1].headers["x-request-id"]).toBe(requestId);
    expect(JSON.stringify(first)).not.toMatch(/synthetic-gcp-session|synthetic-operator|synthetic@example\.test|Await approved commercial/);
  });
  it("preview delegates only opaque pair and returns observed blocked qualification", async () => {
    expect(await previewReferralQualification(pair)).toEqual({ status: "preview", preview, message: "Preview only. No award, reservation, cap check or exactly-once execution was performed." });
    expect(JSON.parse(deps.fetch.mock.calls[0]![1].body)).toEqual(pair); expect(deps.authorize).toHaveBeenCalledTimes(1);
    expect(deps.fetch.mock.calls[0]![0]).not.toContain("execute");
  });
  it("revoked authority is freshly checked for every action, including invalid input", async () => {
    deps.authorize.mockRejectedValue(new Error("private-auth"));
    expect(await createReferralRuleVersion({ actor: "forged" }, "bad", true)).toEqual({ status: "error", locked: false, message: "A current GCP Rewards Super Admin session is required." });
    expect(await previewReferralQualification({ email: "forged@example.test" })).toEqual({ status: "error", message: "A current GCP Rewards Super Admin session is required." });
    expect(deps.authorize).toHaveBeenCalledTimes(2); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it.each([undefined, "false", "TRUE", "1", " true "])("missing/non-exact rule gate %s never dispatches", async gate => {
    vi.stubEnv("REWARDS_REFERRAL_RULES_ENABLED", gate);
    expect((await createReferralRuleVersion(ruleInput, requestId, true)).status).toBe("error");
    expect((await previewReferralQualification(pair)).status).toBe("error"); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it("forged actor/version fields and unchecked confirmation cannot write", async () => {
    for (const [input, confirmation] of [[{ ...ruleInput, actor: "forged" }, true], [ruleInput, false]] as const) {
      expect(await createReferralRuleVersion(input, requestId, confirmation)).toMatchObject({ status: "error", locked: false });
    }
    expect(deps.authorize).toHaveBeenCalledTimes(2); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it.each(["network", "malformed", "conflict", "disabled", "forbidden"])("%s post-dispatch version outcome locks unchanged intent with finite message", async mode => {
    if (mode === "network") deps.fetch.mockRejectedValue(new Error("private HTTP credential"));
    else deps.fetch.mockResolvedValue(mode === "malformed" ? Response.json({ awarded: true }, { status: 201 })
      : new Response("private HTTP credential", { status: mode === "conflict" ? 409 : mode === "disabled" ? 503 : 403 }));
    const result = await createReferralRuleVersion(ruleInput, requestId, true);
    expect(result).toMatchObject({ status: "error", locked: true }); expect(result.message).toContain("unchanged values");
    expect(JSON.stringify(result)).not.toMatch(/private HTTP|awarded.*true/); expect(deps.fetch).toHaveBeenCalledTimes(1);
  });
  it("same-origin provenance fails closed, no credential/HTTP read", async () => {
    deps.headers.mockResolvedValue(new Headers()); expect(await createReferralRuleVersion(ruleInput, requestId, true)).toMatchObject({ status: "error", locked: false });
    expect(deps.credential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled();
  });
});
