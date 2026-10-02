import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/legal/rewards-policies", () => ({ REWARDS_POLICIES_REQUIRE_REVIEW: false }));
import { actor, adminFixture, adminPreview, batchId, contact, form, ref } from "./rewards-campaign-admin-fixture";

afterEach(() => { vi.restoreAllMocks(); });
describe("Rewards draft/preview/explicit queue server commands (injected offline authority/store)", () => {
  it("freshly checks each workspace/preview/enqueue and final write; only server actor/contact reach outbox", async () => {
    const f = adminFixture(); expect(await f.admin.workspace()).toEqual({ state: "ready", previewEnabled: true, enqueueEnabled: true });
    expect(f.authorize).toHaveBeenCalledTimes(1);
    const p = await adminPreview(f); expect(f.authorize).toHaveBeenCalledTimes(3); expect(f.enqueue).not.toHaveBeenCalled();
    expect(JSON.stringify(p)).not.toMatch(/synthetic@example\.test|operator@example\.test|synthetic-operator|currentApprovedGrant|capability|job/);
    expect(p.rendered.text).toContain("Unsubscribe from promotional emails:"); expect(p.rendered.html).toContain("logo-lockup-ink-on-white.png");
    expect(await f.admin.enqueue(p, form({}, true))).toEqual({ status: "queued", batchId, count: 1, message: "One message queued. This does not confirm it was sent or delivered." });
    expect(f.authorize).toHaveBeenCalledTimes(6); expect(f.contactReader).toHaveBeenCalledTimes(2); expect(f.contactReader).toHaveBeenLastCalledWith(ref);
    expect(f.checkDispatch).toHaveBeenCalledTimes(2);
    expect(f.enqueue).toHaveBeenCalledWith(expect.objectContaining({ createdBy: actor.userId, templateKey: "rewards-promotion-v1",
      recipients: [expect.objectContaining({ to: contact.email, entityId: ref.memberId, entityType: "rewards_member" })] }));
    expect(JSON.stringify(f.enqueue.mock.calls)).not.toMatch(/synthetic-exact-uid|cookie|capability|currentApprovedGrant/);
    expect(f.authorize.mock.invocationCallOrder.at(-1)).toBeLessThan(f.enqueue.mock.invocationCallOrder[0]!);
  });
  it("auth is fresh even on invalid inputs and disabled configuration", async () => {
    const f = adminFixture(); f.env.REWARDS_CAMPAIGN_PRODUCER_ENABLED = undefined; f.authorize.mockRejectedValue(new Error("private-cookie-detail"));
    expect(await f.admin.workspace()).toEqual({ state: "forbidden" });
    for (const result of [await f.admin.preview(form({ email: "forged@example.test" })), await f.admin.enqueue({}, form({}, true))]) {
      expect(result).toEqual({ status: "error", message: "A current Rewards Super Admin session is required." });
    }
    expect(f.authorize).toHaveBeenCalledTimes(3); expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each([undefined, "false", "TRUE", "1", " true "])("operations gate %s permits local draft only", async value => {
    const f = adminFixture(); f.env.REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED = value;
    expect(await f.admin.workspace()).toEqual({ state: "ready", previewEnabled: false, enqueueEnabled: false });
    expect((await f.admin.preview(form())).status).toBe("error"); expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each(["REWARDS_CAMPAIGN_PRODUCER_ENABLED", "REWARDS_MARKETING_ENABLED", "REWARDS_MARKETING_PERMISSION_ENABLED", "REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED", "REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256", "RESEND_FROM_EMAIL"])("missing %s blocks contact lookup and writes", async gate => {
    const f = adminFixture(); delete f.env[gate];
    expect((await f.admin.preview(form())).status).toBe("error"); expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each(["email", "createdBy", "capability", "kind", "job", "grant", "cookie"])("browser %s cannot provide authority", async name => {
    const f = adminFixture(); const p = await adminPreview(f); f.contactReader.mockClear();
    expect((await f.admin.preview(form({ [name]: "forged" }))).status).toBe("error");
    expect((await f.admin.enqueue(p, form({ [name]: "forged" }, true))).status).toBe("error");
    expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each([{ subject: "x".repeat(161) }, { heading: "x".repeat(161) }, { message: "x".repeat(2001) }, { subject: " padded" },
    { message: "two\nlines" }, { uid: "member@example.test" }, { memberId: "legacy-id" }])("strict draft/ref limits reject %j", async changes => {
    const f = adminFixture(); expect((await f.admin.preview(form(changes))).status).toBe("error");
    expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("rejects duplicate values/files; permits only framework action metadata", async () => {
    const f = adminFixture(); const duplicate = form(); duplicate.append("uid", ref.uid);
    const file = form(); file.set("subject", new Blob(["draft"]), "draft.txt");
    for (const value of [duplicate, file]) expect((await f.admin.preview(value)).status).toBe("error");
    expect(f.contactReader).not.toHaveBeenCalled();
    expect((await f.admin.preview(form({ "$ACTION_ID_synthetic": "" }))).status).toBe("preview");
  });
  it("renders draft input as escaped text only", async () => {
    const f = adminFixture(); const p = await f.admin.preview(form({ heading: '<img src=x onerror="alert(1)">', message: "<script>bad()</script> & text" }));
    expect(p.status).toBe("preview"); if (p.status !== "preview") return;
    expect(p.rendered.html).toContain("&lt;script&gt;bad()&lt;/script&gt; &amp; text");
    expect(p.rendered.html).not.toContain("<script>"); expect(p.rendered.html).not.toContain("<img src=x"); expect(p.reviewed).toBe(false);
    expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each([{ confirmQueue: undefined }, { confirmQueue: "true" }, { subject: "Changed" }, { uid: "changed-uid" }])("explicit confirm/current input required %j", async changes => {
    const f = adminFixture(); const p = await adminPreview(f); f.contactReader.mockClear();
    expect((await f.admin.enqueue(p, form(changes, true))).status).toBe("error"); expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("does not promote browser hashes/reviewed/HTML/headers into a permission lease", async () => {
    const f = adminFixture(); const p = await adminPreview(f);
    expect((await f.admin.enqueue({ ...p, previewDigest: "0".repeat(64) }, form({}, true))).status).toBe("error");
    delete f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256;
    expect((await f.admin.enqueue({ ...p, reviewed: true, rendered: { ...p.rendered, html: "FORGED" } }, form({}, true))).status).toBe("error");
    expect(f.enqueue).not.toHaveBeenCalled();
    f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 = p.templateDigest;
    expect((await f.admin.enqueue({ ...p, rendered: { ...p.rendered, html: "FORGED" }, headers: { ...p.headers, "List-Unsubscribe": "FORGED" } }, form({}, true))).status).toBe("queued");
    expect(JSON.stringify(f.enqueue.mock.calls)).not.toContain("FORGED");
  });
  it("strict prior state rejects extra trusted context and invalid preview shapes", async () => {
    const f = adminFixture(); const p = await adminPreview(f); f.contactReader.mockClear();
    for (const previous of [{ ...p, recipient: contact }, { ...p, reviewed: false }, { ...p, status: "queued" }, null]) {
      expect((await f.admin.enqueue(previous, form({}, true))).status).toBe("error");
    }
    expect(f.contactReader).not.toHaveBeenCalled(); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("separate explicit enqueue gate stays off while preview remains available", async () => {
    const f = adminFixture(); delete f.env.REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED;
    expect(await f.admin.workspace()).toEqual({ state: "ready", previewEnabled: true, enqueueEnabled: false }); const p = await adminPreview(f);
    expect((await f.admin.enqueue(p, form({}, true))).status).toBe("error"); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each(["marketing_consent_not_granted", "marketing_suppressed", "marketing_consent_unavailable"])("fresh permission %s cannot queue after preview", async code => {
    const f = adminFixture(); const p = await adminPreview(f); f.checkDispatch.mockResolvedValue({ allowed: false, code } as never);
    expect((await f.admin.enqueue(p, form({}, true))).status).toBe("error"); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each(["changed-email", "disabled", "contact-outage", "paused", "override-outage", "auth-revoked", "actor-changed", "final-auth-revoked"])("current %s refuses without an outbox write", async mode => {
    const f = adminFixture(); const p = await adminPreview(f);
    if (mode === "changed-email") f.contactReader.mockResolvedValue({ ...contact, email: "changed@example.test" });
    if (mode === "disabled") f.contactReader.mockResolvedValue({ ...contact, disabled: true } as never);
    if (mode === "contact-outage") f.contactReader.mockRejectedValue(new Error("private-contact"));
    if (mode === "paused") f.readOverride.mockResolvedValue({ disabled: true } as never);
    if (mode === "override-outage") f.readOverride.mockRejectedValue(new Error("private-SQL"));
    if (mode === "auth-revoked") f.authorize.mockRejectedValue(new Error("private-grant"));
    if (mode === "actor-changed") f.authorize.mockResolvedValueOnce(actor).mockResolvedValue({ ...actor, userId: "changed-operator" });
    if (mode === "final-auth-revoked") f.authorize.mockResolvedValueOnce(actor).mockResolvedValueOnce(actor).mockRejectedValue(new Error("private-grant"));
    const result = await f.admin.enqueue(p, form({}, true)); expect(["error", "uncertain"]).toContain(result.status);
    expect(JSON.stringify(result)).not.toMatch(/private-|changed@example\.test/); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("configuration closed during fresh reads cannot reach final write", async () => {
    const f = adminFixture(); const p = await adminPreview(f);
    f.checkDispatch.mockImplementation(async () => { delete f.env.REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED; return { allowed: true }; });
    expect((await f.admin.enqueue(p, form({}, true))).status).toBe("uncertain"); expect(f.enqueue).not.toHaveBeenCalled();
  });
  it.each(["throw", "invalid-batch", "wrong-count"])("%s outbox outcome is uncertain, never claimed sent/delivered or auto-retried", async mode => {
    const f = adminFixture(); const p = await adminPreview(f);
    if (mode === "throw") f.enqueue.mockRejectedValue(new Error("private-write"));
    else f.enqueue.mockResolvedValue({ batchId: mode === "invalid-batch" ? "bad" : batchId, count: mode === "wrong-count" ? 2 : 1 });
    expect(await f.admin.enqueue(p, form({}, true))).toEqual({ status: "uncertain", message: "The queue outcome could not be confirmed. Check Messaging before trying again." });
    expect(f.enqueue).toHaveBeenCalledTimes(1);
  });
});
