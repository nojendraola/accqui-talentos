import { describe, expect, it, vi } from "vitest";
import {
  PRE_AUTH_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  createSessionBridge,
  decodeSupabaseSession,
  hashSessionId,
  isSessionId,
  newSessionId,
  webSessionStoreEnabled,
  type StoredWebSession,
  type WebSessionStore,
} from "@/lib/supabase/web-session";

const KEY = "sb-kslhjgbvivxtgbeikpsr-auth-token";
const ALICE = "1696cb49-0077-4ad1-8e67-3bfa2b0810b8";
const BOB = "21370700-a52a-4003-a2a6-b53336cf7959";

const sessionValue = (userId: string, expiresAt: number, refresh = "r1") =>
  `base64-${Buffer.from(JSON.stringify({ access_token: "a.b.c", refresh_token: refresh, expires_at: expiresAt, user: { id: userId } })).toString("base64url")}`;

/** Behaves like the SQL functions: pre-auth never overwrites a signed-in row; a session write only moves forward for the same user. */
function fakeStore(rows = new Map<string, StoredWebSession>()) {
  const store: WebSessionStore & { rows: Map<string, StoredWebSession> } = {
    rows,
    load: vi.fn(async (idHash) => rows.get(idHash) ?? null),
    savePreAuth: vi.fn(async (idHash, data) => {
      const row = rows.get(idHash);
      if (row?.userId) return;
      rows.set(idHash, { idHash, data, userId: null, sessionExpiresAt: null });
    }),
    saveSession: vi.fn(async (idHash, data, userId, sessionExpiresAt) => {
      const row = rows.get(idHash);
      if (row && (row.userId !== userId || (row.sessionExpiresAt ?? 0) > sessionExpiresAt)) return false;
      rows.set(idHash, { idHash, data, userId, sessionExpiresAt });
      return true;
    }),
    remove: vi.fn(async (idHash) => { rows.delete(idHash); }),
  };
  return store;
}

function jar(initial?: string) {
  let value = initial;
  const writes: { id: string; maxAge: number }[] = [];
  return {
    writes,
    cleared: 0,
    get: () => value,
    set(id: string, maxAge: number) { value = id; writes.push({ id, maxAge }); },
    clear() { value = undefined; this.cleared += 1; },
  };
}

describe("session IDs", () => {
  it("are 256-bit, URL-safe and stored only as a SHA-256", () => {
    const id = newSessionId();
    expect(isSessionId(id)).toBe(true);
    expect(newSessionId()).not.toBe(id);
    expect(hashSessionId(id)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionId(id)).not.toContain(id);
    for (const bad of ["", "short", `${id}x`, "../../etc/passwd", 42]) expect(isSessionId(bad)).toBe(false);
  });
});

describe("reading the Supabase session back", () => {
  it("decodes whole, chunked and raw sessions, and refuses junk", () => {
    const value = sessionValue(ALICE, 2_000_000_000);
    expect(decodeSupabaseSession({ [KEY]: value }, KEY)).toEqual({ userId: ALICE, expiresAt: 2_000_000_000 });
    expect(decodeSupabaseSession({ [`${KEY}.0`]: value.slice(0, 40), [`${KEY}.1`]: value.slice(40) }, KEY)).toEqual({ userId: ALICE, expiresAt: 2_000_000_000 });
    expect(decodeSupabaseSession({ [KEY]: JSON.stringify({ expires_at: 5, user: { id: BOB } }) }, KEY)).toEqual({ userId: BOB, expiresAt: 5 });
    expect(decodeSupabaseSession({ [`${KEY}-code-verifier`]: "v" }, KEY)).toBeNull();
    expect(decodeSupabaseSession({ [KEY]: "base64-not-json" }, KEY)).toBeNull();
  });
});

describe("the session bridge", () => {
  it("creates nothing for anonymous visitors", async () => {
    const store = fakeStore();
    const cookie = jar();
    const bridge = createSessionBridge({ jar: cookie, store, storageKey: KEY });
    expect(await bridge.getAll()).toEqual([]);
    await bridge.setAll([]);
    expect(store.rows.size).toBe(0);
    expect(cookie.writes).toEqual([]);
    expect(store.load).not.toHaveBeenCalled();
  });

  it("keeps a Google sign-in's PKCE verifier in a short-lived row", async () => {
    const store = fakeStore();
    const cookie = jar();
    await createSessionBridge({ jar: cookie, store, storageKey: KEY }).setAll([{ name: `${KEY}-code-verifier`, value: "verifier-1" }]);
    expect(cookie.writes).toHaveLength(1);
    expect(cookie.writes[0]!.maxAge).toBe(PRE_AUTH_TTL_SECONDS);
    expect([...store.rows.values()]).toEqual([{ idHash: hashSessionId(cookie.writes[0]!.id), data: { [`${KEY}-code-verifier`]: "verifier-1" }, userId: null, sessionExpiresAt: null }]);
  });

  it("finishes sign-in under a NEW ID and deletes the pre-sign-in row", async () => {
    const store = fakeStore();
    const cookie = jar();
    await createSessionBridge({ jar: cookie, store, storageKey: KEY }).setAll([{ name: `${KEY}-code-verifier`, value: "verifier-1" }]);
    const preAuthId = cookie.get()!;

    // The callback request: a fresh bridge reads the verifier back, then the exchange writes the session.
    const callback = createSessionBridge({ jar: cookie, store, storageKey: KEY });
    expect(await callback.getAll()).toEqual([{ name: `${KEY}-code-verifier`, value: "verifier-1" }]);
    await callback.setAll([
      { name: KEY, value: sessionValue(ALICE, 2_000_000_000) },
      { name: `${KEY}-code-verifier`, value: "", options: { maxAge: 0 } },
    ]);

    const sessionId = cookie.get()!;
    expect(sessionId).not.toBe(preAuthId);
    expect(cookie.writes.at(-1)!.maxAge).toBe(SESSION_TTL_SECONDS);
    expect(store.rows.has(hashSessionId(preAuthId))).toBe(false);
    expect(store.rows.get(hashSessionId(sessionId))).toMatchObject({ userId: ALICE, sessionExpiresAt: 2_000_000_000, data: { [KEY]: sessionValue(ALICE, 2_000_000_000) } });
  });

  it("stores a refresh only when it is newer, so a slow request cannot restore a spent token", async () => {
    const id = newSessionId();
    const store = fakeStore(new Map([[hashSessionId(id), { idHash: hashSessionId(id), data: { [KEY]: sessionValue(ALICE, 2_000, "r1") }, userId: ALICE, sessionExpiresAt: 2_000 }]]));
    const cookie = jar(id);

    await createSessionBridge({ jar: cookie, store, storageKey: KEY }).setAll([{ name: KEY, value: sessionValue(ALICE, 3_000, "r2") }]);
    expect(store.rows.get(hashSessionId(id))!.data[KEY]).toBe(sessionValue(ALICE, 3_000, "r2"));

    // A request that started before the refresh finishes late, carrying the older session.
    await createSessionBridge({ jar: cookie, store, storageKey: KEY }).setAll([{ name: KEY, value: sessionValue(ALICE, 2_500, "r1") }]);
    expect(store.rows.get(hashSessionId(id))!.data[KEY]).toBe(sessionValue(ALICE, 3_000, "r2"));
    expect(cookie.get()).toBe(id);
    expect(cookie.writes).toEqual([]);
  });

  it("deletes the row and clears the cookie on sign-out", async () => {
    const id = newSessionId();
    const store = fakeStore(new Map([[hashSessionId(id), { idHash: hashSessionId(id), data: { [KEY]: sessionValue(ALICE, 2_000) }, userId: ALICE, sessionExpiresAt: 2_000 }]]));
    const cookie = jar(id);
    await createSessionBridge({ jar: cookie, store, storageKey: KEY }).setAll([{ name: KEY, value: "", options: { maxAge: 0 } }]);
    expect(store.rows.size).toBe(0);
    expect(cookie.get()).toBeUndefined();
    expect(cookie.cleared).toBe(1);
  });

  it("rotates the ID when a different person signs in on the same browser", async () => {
    const id = newSessionId();
    const store = fakeStore(new Map([[hashSessionId(id), { idHash: hashSessionId(id), data: { [KEY]: sessionValue(ALICE, 2_000) }, userId: ALICE, sessionExpiresAt: 2_000 }]]));
    const cookie = jar(id);
    await createSessionBridge({ jar: cookie, store, storageKey: KEY }).setAll([{ name: KEY, value: sessionValue(BOB, 9_000) }]);
    expect(cookie.get()).not.toBe(id);
    expect(store.rows.has(hashSessionId(id))).toBe(false);
    expect(store.rows.get(hashSessionId(cookie.get()!))!.userId).toBe(BOB);
  });

  it("reads an unreachable store or a malformed cookie as signed out, never as someone else", async () => {
    const broken = fakeStore();
    vi.mocked(broken.load).mockRejectedValueOnce(new Error("down"));
    expect(await createSessionBridge({ jar: jar(newSessionId()), store: broken, storageKey: KEY }).getAll()).toEqual([]);
    const store = fakeStore();
    expect(await createSessionBridge({ jar: jar("not-a-session-id"), store, storageKey: KEY }).getAll()).toEqual([]);
    expect(store.load).not.toHaveBeenCalled();
  });
});

describe("switch", () => {
  const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;
  it("is on only when set exactly, and only for the main site", () => {
    expect(webSessionStoreEnabled(env({ ACCQUI_WEB_SESSION_STORE: "true" }))).toBe(true);
    expect(webSessionStoreEnabled(env({ ACCQUI_WEB_SESSION_STORE: "true", ACCQUI_PRODUCT_SURFACE: "main" }))).toBe(true);
    expect(webSessionStoreEnabled(env({ ACCQUI_WEB_SESSION_STORE: "TRUE" }))).toBe(false);
    expect(webSessionStoreEnabled(env({}))).toBe(false);
    expect(webSessionStoreEnabled(env({ ACCQUI_WEB_SESSION_STORE: "true", ACCQUI_PRODUCT_SURFACE: "rewards" }))).toBe(false);
  });
});
