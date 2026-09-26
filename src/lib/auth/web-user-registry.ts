import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { isRegistryUid } from "./web-account-rules";

// Supabase `auth.users` stays the user REGISTRY after web sign-in moves to
// Identity Platform: 44 foreign keys and the profile trigger reference it. It
// holds no password for new accounts; credentials live in Identity Platform.

export class RegistryError extends Error {
  constructor(readonly reason: "email-exists" | "unavailable") {
    super(reason === "email-exists" ? "A registry account already uses that email." : "The account registry is unavailable.");
    this.name = "RegistryError";
  }
}

export interface WebUserRegistry {
  exists(uid: string): Promise<boolean>;
  create(user: { id: string; email: string; emailConfirmed: boolean; fullName?: string }): Promise<void>;
  remove(id: string): Promise<void>;
}

export function supabaseUserRegistry(): WebUserRegistry {
  const admin = () => supabaseAdmin().auth.admin;
  return {
    async exists(uid) {
      if (!isRegistryUid(uid)) return false;
      const { data, error } = await admin().getUserById(uid);
      if (error) {
        if (error.status === 404) return false;
        throw new RegistryError("unavailable");
      }
      return Boolean(data.user);
    },
    async create({ id, email, emailConfirmed, fullName }) {
      if (!isRegistryUid(id)) throw new RegistryError("unavailable");
      const { error } = await admin().createUser({
        id,
        email,
        email_confirm: emailConfirmed,
        user_metadata: fullName ? { full_name: fullName } : {},
      });
      if (error) throw new RegistryError(error.code === "email_exists" ? "email-exists" : "unavailable");
    },
    async remove(id) {
      if (!isRegistryUid(id)) return;
      await admin().deleteUser(id);
    },
  };
}
