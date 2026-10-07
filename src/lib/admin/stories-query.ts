import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import type { AdminSearchParams } from "./applications-query";

export const STORIES_PAGE_SIZE = 50;
export type StoryScope = "active" | "archived" | "spam";
export const STORY_PAGE_KEYS = { active: "page", archived: "archivePage", spam: "spamPage" } as const;

export function storyPage(sp: AdminSearchParams, scope: StoryScope): number {
  const raw = sp[STORY_PAGE_KEYS[scope]];
  const value = typeof raw === "string" ? Number(raw) : 1;
  return Number.isSafeInteger(value) && value >= 1 && value <= 1_000_000 ? value : 1;
}

export function storiesHref(sp: AdminSearchParams, scope: StoryScope, page: number): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(STORY_PAGE_KEYS) as StoryScope[]) {
    const value = key === scope ? page : storyPage(sp, key);
    if (value > 1) params.set(STORY_PAGE_KEYS[key], String(value));
  }
  return `/admin/stories${params.size ? `?${params}` : ""}`;
}

export function storyScopeQuery(db: SupabaseClient<Database>, scope: StoryScope) {
  let query = db.from("story_submissions").select(
    "id, created_at, ever_rented, city, story, discovered_after, issues, challenged, wished_existed, consent_publish, email, wants_updates, honeypot_tripped, read_at, replied_at, themes, founder_note, insight_candidate, included_in_edition_id, archived_at",
    { count: "exact" },
  );
  if (scope === "spam") return query.eq("honeypot_tripped", true);
  query = query.eq("honeypot_tripped", false);
  return scope === "active" ? query.is("archived_at", null) : query.not("archived_at", "is", null);
}

export async function storyPageQuery(db: SupabaseClient<Database>, sp: AdminSearchParams, scope: StoryScope) {
  const from = (storyPage(sp, scope) - 1) * STORIES_PAGE_SIZE;
  const read = (offset: number) => storyScopeQuery(db, scope)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(offset, from + STORIES_PAGE_SIZE - 1);
  const first = await read(from);
  if (first.error) return first;
  const incomplete = () => ({ ...first, data: null, count: null, error: new Error("The story page could not be read completely. Reload to retry.") });
  if (first.count === null || !first.data) return incomplete();
  const rows = [...first.data];
  const expected = Math.min(STORIES_PAGE_SIZE, Math.max(0, first.count - from));
  // A configured response ceiling may be smaller than our page. Fill the page
  // from the next ACTUAL returned offset, so continuation cannot skip stories.
  while (rows.length < expected) {
    const next = await read(from + rows.length);
    if (next.error) return next;
    if (next.count !== first.count || !next.data?.length) return incomplete();
    const seen = new Set(rows.map((row) => row.id));
    if (next.data.some((row) => seen.has(row.id))) return incomplete();
    rows.push(...next.data);
  }
  return { ...first, data: rows };
}
