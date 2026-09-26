import { createHash, randomBytes } from "node:crypto";

// Server-side Supabase sessions for accqui.com, which is served through
// Firebase Hosting. Firebase forwards exactly one cookie to the app, the one
// named `__session`, and drops Supabase's own `sb-*` cookies, so no sign-in
// could persist. This bridge keeps what @supabase/ssr would have put in its
// cookies in a server-side store, and puts only an opaque random ID in
// `__session`.
//
// Rules (each one prevents a real failure):
// - The cookie holds a random ID; the store is keyed by its SHA-256, so a
//   leaked table row cannot be replayed as a cookie.
// - Anonymous traffic never creates a row.
// - A row holding only a PKCE verifier (sign-in in progress) lives 15 minutes.
// - The ID is ROTATED on every successful sign-in (and on a change of user),
//   so the pre-sign-in ID can never become a fixated session.
// - A session is written back only when it is newer than the stored one, so a
//   slow request can never restore a spent refresh token.
// - Signing out, or a session Supabase refuses, deletes the row.
//
// This is a bridge until web sign-in moves to Firebase Authentication
// (docs/architecture/firebase-auth-on-hosting.md), which puts its own session
// cookie in `__session`.

export const WEB_SESSION_COOKIE = "__session";
export const PRE_AUTH_TTL_SECONDS = 15 * 60;
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export function webSessionStoreEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const surface = (env.ACCQUI_PRODUCT_SURFACE ?? env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE ?? "main").trim().toLowerCase();
  return env.ACCQUI_WEB_SESSION_STORE === "true" && (surface === "" || surface === "main");
}

export function newSessionId(): string {
  return randomBytes(32).toString("base64url");
}

export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function hashSessionId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

export interface SessionJar {
  get(): string | undefined;
  set(id: string, maxAgeSeconds: number): void;
  clear(): void;
}

export interface StoredWebSession {
  idHash: string;
  data: Record<string, string>;
  userId: string | null;
  sessionExpiresAt: number | null;
}

export interface WebSessionStore {
  load(idHash: string): Promise<StoredWebSession | null>;
  savePreAuth(idHash: string, data: Record<string, string>, ttlSeconds: number): Promise<void>;
  /** Writes only when there is no stored session or the new one expires no earlier. Returns whether it wrote. */
  saveSession(idHash: string, data: Record<string, string>, userId: string, sessionExpiresAt: number, ttlSeconds: number): Promise<boolean>;
  remove(idHash: string): Promise<void>;
}

/** The session @supabase/ssr stored under `storageKey`, possibly split into `.0`, `.1`, … chunks. */
export function decodeSupabaseSession(data: Record<string, string>, storageKey: string): { userId: string; expiresAt: number } | null {
  let raw = data[storageKey];
  if (raw === undefined) {
    const parts: string[] = [];
    for (let i = 0; data[`${storageKey}.${i}`] !== undefined; i += 1) parts.push(data[`${storageKey}.${i}`]!);
    if (parts.length === 0) return null;
    raw = parts.join("");
  }
  try {
    const json = raw.startsWith("base64-") ? Buffer.from(raw.slice("base64-".length), "base64url").toString("utf8") : raw;
    const session = JSON.parse(json) as { expires_at?: unknown; user?: { id?: unknown } };
    const userId = session.user?.id;
    const expiresAt = session.expires_at;
    if (typeof userId !== "string" || !userId || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
    return { userId, expiresAt };
  } catch {
    return null;
  }
}

type CookieWrite = { name: string; value: string; options?: { maxAge?: number } };

/** The cookie adapter @supabase/ssr uses in place of real cookies. One per request. */
export function createSessionBridge({ jar, store, storageKey }: { jar: SessionJar; store: WebSessionStore; storageKey: string }) {
  let loaded: StoredWebSession | null | undefined;

  async function current(): Promise<StoredWebSession | null> {
    if (loaded !== undefined) return loaded;
    const id = jar.get();
    if (!isSessionId(id)) return (loaded = null);
    try {
      loaded = await store.load(hashSessionId(id));
    } catch {
      loaded = null; // An unreadable store reads as signed out, never as someone else.
    }
    return loaded;
  }

  return {
    async getAll(): Promise<{ name: string; value: string }[]> {
      const record = await current();
      return record ? Object.entries(record.data).map(([name, value]) => ({ name, value })) : [];
    },

    async setAll(writes: CookieWrite[]): Promise<void> {
      const record = await current();
      const data: Record<string, string> = { ...(record?.data ?? {}) };
      for (const { name, value, options } of writes) {
        if (!value || options?.maxAge === 0) delete data[name];
        else data[name] = value;
      }
      const session = decodeSupabaseSession(data, storageKey);

      if (!session) {
        if (record?.userId || Object.keys(data).length === 0) {
          // Signed out, refused by Supabase, or nothing left: the row goes.
          if (record) await store.remove(record.idHash);
          if (jar.get()) jar.clear();
          loaded = null;
          return;
        }
        // Sign-in in progress (a PKCE verifier only): short-lived row.
        const id = record ? undefined : newSessionId();
        const idHash = record?.idHash ?? hashSessionId(id!);
        await store.savePreAuth(idHash, data, PRE_AUTH_TTL_SECONDS);
        if (id) jar.set(id, PRE_AUTH_TTL_SECONDS);
        loaded = { idHash, data, userId: null, sessionExpiresAt: null };
        return;
      }

      if (!record?.userId || record.userId !== session.userId) {
        // A new sign-in: a fresh ID, never the pre-sign-in one.
        const id = newSessionId();
        const idHash = hashSessionId(id);
        await store.saveSession(idHash, data, session.userId, session.expiresAt, SESSION_TTL_SECONDS);
        if (record) await store.remove(record.idHash);
        jar.set(id, SESSION_TTL_SECONDS);
        loaded = { idHash, data, userId: session.userId, sessionExpiresAt: session.expiresAt };
        return;
      }

      // A refresh of the same session: only ever moves forward.
      const wrote = await store.saveSession(record.idHash, data, session.userId, session.expiresAt, SESSION_TTL_SECONDS);
      if (wrote) loaded = { ...record, data, sessionExpiresAt: session.expiresAt };
    },
  };
}
