"use server";

// The Move-In entry state, for the WEB app.
//
// ── THIS FILE IS NOW ONLY THE COOKIE EDGE ──────────────────────────────────
// The decision itself — the five states, the occupancy-first read, the cohort
// gate and every comment explaining them — lives in
// `src/lib/property/entry-state.ts`. It moved because `GET /v1/entry-state`
// needs the same answer for a caller identified by a BEARER TOKEN, and a route
// that called this action would inherit the cookie identity resolved below:
// native clients share an origin with the web app, so a cookie authenticates
// exactly the requests the v1 API must refuse (`src/lib/auth/actor.ts`).
//
// So what remains here is the one thing that is genuinely web-specific —
// "who is the browser signed in as?" — and the SIGNED_OUT answer that only a
// cookie surface can produce. The action's signature is unchanged; `page.tsx`
// and `new/page.tsx` are untouched.
//
// NOTE: everything exported from a "use server" file is a callable action, so
// the types live in that plain module and are imported, never re-exported from
// here — a re-exported type compiles to an undefined runtime identifier.

import { supabaseServer } from "@/lib/supabase/server";
import { resolveMoveInEntryState } from "@/lib/property/entry-state";
import type { MoveInEntryState } from "@/lib/property/entry-state";

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

export async function getMoveInEntryState(): Promise<MoveInEntryState> {
  const userId = await currentUserId();
  // The only branch that belongs to the cookie surface: a page anyone can load
  // may have no session at all, and the hub renders that state rather than
  // erroring. Everything past this point is identity-agnostic.
  if (!userId) return { kind: "SIGNED_OUT" };

  return resolveMoveInEntryState(userId);
}
