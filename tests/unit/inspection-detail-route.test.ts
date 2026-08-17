// GET /v1/inspections/{id} at the TRANSPORT layer: the route's job is to turn a
// verified caller + a read-model outcome into the right HTTP status and body,
// and nothing else. Auth and readiness are the shared wrappers' job (proven in
// actor.test.ts and ready.test.ts) and the projection is the read model's
// (inspection-detail.test.ts); here all three are mocked so ONLY the mapping is
// under test.
//
// BEARER-ONLY / COOKIE REFUSAL is not re-proven here: `withActor` resolves
// identity through `resolveActor`, whose bearer-only behaviour — a cookie never
// authenticates, and no stray network call happens without a bearer — is pinned
// exhaustively in actor.test.ts. This route inherits it by construction.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDetail, actorState, adminRpc } = vi.hoisted(() => ({
  getDetail: vi.fn(),
  actorState: {
    result: { ok: true, userId: "user-1" } as
      | { ok: true; userId: string }
      | { ok: false; reason: string },
  },
  adminRpc: {
    result: { data: { setupReady: true }, error: null } as {
      data: unknown;
      error: unknown;
    },
  },
}));

vi.mock("@/lib/auth/actor", () => ({
  resolveActor: () => Promise.resolve(actorState.result),
  ActorVerificationUnavailableError: class ActorVerificationUnavailableError extends Error {},
}));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ rpc: () => Promise.resolve(adminRpc.result) }),
}));
vi.mock("@/lib/property/inspection-view", () => ({
  getInspectionDetailForUser: getDetail,
}));

import { GET } from "@/app/api/v1/inspections/[inspectionId]/route";

const VALID_ID = "22222222-2222-4222-8222-222222222222";

const SAMPLE_DETAIL = {
  id: VALID_ID,
  propertyId: "11111111-1111-4111-8111-111111111111",
  inspectionType: "MOVE_IN",
  status: "IN_PROGRESS",
  inspectionContractVersion: 1,
  windowStartsAt: "2026-09-01T00:00:00.000Z",
  windowEndsAt: "2026-09-15T00:00:00.000Z",
  startedAt: null,
  completedAt: null,
  cancelledAt: null,
  rooms: [],
  participants: [],
  viewerParticipantId: null,
};

function call(id = VALID_ID) {
  const request = new Request(`https://example.test/v1/inspections/${id}`, {
    headers: { Authorization: "Bearer t" },
  });
  return GET(request, { params: Promise.resolve({ inspectionId: id }) });
}

beforeEach(() => {
  getDetail.mockReset();
  actorState.result = { ok: true, userId: "user-1" };
  adminRpc.result = { data: { setupReady: true }, error: null };
});

describe("GET /v1/inspections/{id} — success", () => {
  it("returns 200 with the read model's data, passed straight through", async () => {
    getDetail.mockResolvedValue({ ok: true, data: SAMPLE_DETAIL });

    const res = await call();

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: unknown };
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(SAMPLE_DETAIL);
    // The verified user id, and the validated id, reach the read model.
    expect(getDetail).toHaveBeenCalledWith(VALID_ID, "user-1");
  });
});

describe("GET /v1/inspections/{id} — the outcome→status mapping", () => {
  it("NOT_FOUND becomes 404 (no existence oracle, one message for 'gone' and 'not yours')", async () => {
    getDetail.mockResolvedValue({ ok: false, reason: "NOT_FOUND" });

    const res = await call();

    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("READ_FAILED becomes 500 INTERNAL, NEVER 404 — a query fault is not 'not there'", async () => {
    getDetail.mockResolvedValue({ ok: false, reason: "READ_FAILED" });

    const res = await call();

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INTERNAL");
  });
});

describe("GET /v1/inspections/{id} — the edge refuses before the read model", () => {
  it("a malformed id is a 400, and the read model is never consulted", async () => {
    const res = await call("not-a-uuid");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("BAD_REQUEST");
    expect(getDetail).not.toHaveBeenCalled();
  });

  it("an unauthenticated caller is 401, and the read model is never consulted", async () => {
    actorState.result = { ok: false, reason: "MISSING" };

    const res = await call();

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHENTICATED");
    expect(getDetail).not.toHaveBeenCalled();
  });

  it("an expired token is 401 TOKEN_EXPIRED (refresh & retry), not a plain sign-out", async () => {
    actorState.result = { ok: false, reason: "EXPIRED" };

    const res = await call();

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOKEN_EXPIRED");
    expect(getDetail).not.toHaveBeenCalled();
  });

  it("a caller whose account is not set up is 403 ACCOUNT_SETUP_REQUIRED, and the read model is never consulted", async () => {
    adminRpc.result = { data: { setupReady: false }, error: null };

    const res = await call();

    expect(res.status).toBe(403);
    const body = (await res.json()) as {
      error: { code: string; details?: { reason: string } };
    };
    expect(body.error.code).toBe("FORBIDDEN");
    expect(body.error.details?.reason).toBe("ACCOUNT_SETUP_REQUIRED");
    expect(getDetail).not.toHaveBeenCalled();
  });
});
