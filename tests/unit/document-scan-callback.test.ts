import { beforeEach, describe, expect, it, vi } from "vitest";

const { oidc } = vi.hoisted(() => ({ oidc: { result: { ok: false, reason: "UNCONFIGURED" } as unknown } }));
const { scan } = vi.hoisted(() => ({ scan: { result: { ok: true, documentId: "d", status: "READY", replayed: false } as unknown } }));

vi.mock("@/lib/property/document-oidc", () => ({
  verifyGoogleOidcToken: async () => oidc.result,
}));
vi.mock("@/lib/property/document-scan", () => ({
  applyDocumentScanResult: async () => scan.result,
}));

import { POST } from "@/app/api/internal/document-scan-callback/route";

const UUID = "cccccccc-cccc-cccc-cccc-cccccccccccc";

function req(body: unknown, auth = "Bearer tok"): Request {
  return new Request("https://accqui.com/api/internal/document-scan-callback", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  oidc.result = { ok: true, claims: {} };
  scan.result = { ok: true, documentId: UUID, status: "READY", replayed: false };
});

describe("document-scan-callback route", () => {
  it("returns a BYTE-IDENTICAL 401 for every auth failure (no oracle)", async () => {
    const bodies: string[] = [];
    for (const reason of ["UNCONFIGURED", "BAD_SIGNATURE", "EXPIRED", "WRONG_AUDIENCE", "UNTRUSTED_PRINCIPAL"]) {
      oidc.result = { ok: false, reason };
      const res = await POST(req({ documentId: UUID, verdict: "CLEAN" }));
      expect(res.status).toBe(401);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1); // all identical
  });

  it("also refuses a bare token with no 'Bearer ' prefix", async () => {
    oidc.result = { ok: false, reason: "MALFORMED" };
    const res = await POST(req({ documentId: UUID, verdict: "CLEAN" }, "tok-without-bearer"));
    expect(res.status).toBe(401);
  });

  it("400 on a non-JSON body, a non-UUID id, or an unknown verdict", async () => {
    expect((await POST(req("{not json", "Bearer t"))).status).toBe(400);
    expect((await POST(req({ documentId: "not-a-uuid", verdict: "CLEAN" }))).status).toBe(400);
    expect((await POST(req({ documentId: UUID, verdict: "MAYBE" }))).status).toBe(400);
  });

  it("passes a successful verdict through as 200", async () => {
    const res = await POST(req({ documentId: UUID, verdict: "CLEAN" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "READY", replayed: false });
  });

  it("passes applyDocumentScanResult's 404 and 409 through", async () => {
    scan.result = { ok: false, status: 404, reason: "NOT_FOUND" };
    expect((await POST(req({ documentId: UUID, verdict: "CLEAN" }))).status).toBe(404);
    scan.result = { ok: false, status: 409, reason: "CONFLICT" };
    expect((await POST(req({ documentId: UUID, verdict: "INFECTED" }))).status).toBe(409);
  });
});
