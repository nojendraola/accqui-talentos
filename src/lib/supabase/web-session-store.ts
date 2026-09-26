import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { StoredWebSession, WebSessionStore } from "./web-session";

// The `web_sessions` table (migration 20260926170000_web_sessions): row level
// security on, no policies, browser roles revoked. Only the server reaches it,
// through the service role, keyed by the SHA-256 of the cookie's session ID.

function db(): SupabaseClient {
  return supabaseAdmin() as unknown as SupabaseClient;
}

export function supabaseWebSessionStore(): WebSessionStore {
  return {
    async load(idHash): Promise<StoredWebSession | null> {
      const { data, error } = await db()
        .from("web_sessions")
        .select("id_hash, data, user_id, session_expires_at")
        .eq("id_hash", idHash)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();
      if (error) throw new Error("web session lookup failed");
      if (!data) return null;
      const row = data as { id_hash: string; data: Record<string, string>; user_id: string | null; session_expires_at: string | null };
      return {
        idHash: row.id_hash,
        data: row.data ?? {},
        userId: row.user_id,
        sessionExpiresAt: row.session_expires_at ? Math.floor(Date.parse(row.session_expires_at) / 1000) : null,
      };
    },

    async savePreAuth(idHash, data, ttlSeconds) {
      const { error } = await db().rpc("web_session_save_pre_auth", { p_id_hash: idHash, p_data: data, p_ttl_seconds: ttlSeconds });
      if (error) throw new Error("web session save failed");
    },

    async saveSession(idHash, data, userId, sessionExpiresAt, ttlSeconds) {
      const { data: wrote, error } = await db().rpc("web_session_save", {
        p_id_hash: idHash,
        p_data: data,
        p_user_id: userId,
        p_session_expires_at: new Date(sessionExpiresAt * 1000).toISOString(),
        p_ttl_seconds: ttlSeconds,
      });
      if (error) throw new Error("web session save failed");
      return wrote === true;
    },

    async remove(idHash) {
      const { error } = await db().from("web_sessions").delete().eq("id_hash", idHash);
      if (error) throw new Error("web session delete failed");
    },
  };
}
