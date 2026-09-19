"use server";

// Admin community server actions. Every exported function is independently
// callable, so each one resolves a verified browser identity and asks the
// selected provider-neutral Community repository to re-authorize the actor.
import { revalidatePath } from "next/cache";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { communityRepository } from "@/lib/community";
import type { CommunityActor, CommunityRepository } from "@/lib/community";

async function authorizedRepository(): Promise<{
  actor: CommunityActor;
  repository: CommunityRepository;
}> {
  const identity = await currentBrowserIdentity();
  if (!identity.ok) throw new Error("Not authenticated.");
  const actor = { userId: identity.identity.userId };
  const repository = await communityRepository();
  if (!(await repository.getAdminContext(actor))) {
    throw new Error("Admin access required.");
  }
  return { actor, repository };
}

function refreshCommunity(): void {
  revalidatePath("/community");
  revalidatePath("/admin/community");
}

function optionalText(value: string | undefined): string | null {
  const normalized = value?.trim() || "";
  return normalized || null;
}

// ── postAnnouncement ────────────────────────────────────────────────────────
export async function postAnnouncement(
  title: string,
  body: string,
  pinned: boolean,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (typeof title !== "string" || typeof body !== "string") {
    return { ok: false, error: "Invalid announcement." };
  }
  const trimmedTitle = title.trim();
  const trimmedBody = body.trim();

  if (!trimmedTitle || trimmedTitle.length < 1) {
    return { ok: false, error: "A title is required." };
  }
  if (trimmedTitle.length > 200) {
    return { ok: false, error: "Title must be 200 characters or fewer." };
  }
  if (!trimmedBody || trimmedBody.length < 1) {
    return { ok: false, error: "A body is required." };
  }
  if (trimmedBody.length > 10_000) {
    return { ok: false, error: "Body must be 10,000 characters or fewer." };
  }
  if (typeof pinned !== "boolean") {
    return { ok: false, error: "Invalid pinned state." };
  }

  try {
    const { actor, repository } = await authorizedRepository();
    const id = await repository.createAnnouncement(actor, {
      title: trimmedTitle,
      body: trimmedBody,
      pinned,
    });
    refreshCommunity();
    return { ok: true, id };
  } catch {
    console.error("[community-admin]", {
      operation: "create_announcement",
      status: "failed",
    });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// ── createEvent ─────────────────────────────────────────────────────────────
export async function createEvent(fields: {
  title: string;
  description?: string;
  starts_at?: string;
  location?: string;
  url?: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (
    !fields ||
    typeof fields.title !== "string" ||
    (fields.description !== undefined && typeof fields.description !== "string") ||
    (fields.starts_at !== undefined && typeof fields.starts_at !== "string") ||
    (fields.location !== undefined && typeof fields.location !== "string") ||
    (fields.url !== undefined && typeof fields.url !== "string")
  ) {
    return { ok: false, error: "Invalid event details." };
  }
  const trimmedTitle = fields.title.trim();
  if (!trimmedTitle || trimmedTitle.length < 1) {
    return { ok: false, error: "A title is required." };
  }
  if (trimmedTitle.length > 200) {
    return { ok: false, error: "Title must be 200 characters or fewer." };
  }

  // Validate starts_at if provided
  let startsAt: string | null = null;
  if (fields.starts_at) {
    const d = new Date(fields.starts_at);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Please enter a valid date and time." };
    }
    startsAt = d.toISOString();
    if (startsAt < "2000-01-01T00:00:00.000Z" || startsAt >= "2200-01-01T00:00:00.000Z") {
      return { ok: false, error: "Please enter a date between 2000 and 2199." };
    }
  }
  const description = optionalText(fields.description);
  const location = optionalText(fields.location);
  const url = optionalText(fields.url);
  if (description && description.length > 10_000) {
    return { ok: false, error: "Description must be 10,000 characters or fewer." };
  }
  if (location && location.length > 300) {
    return { ok: false, error: "Location must be 300 characters or fewer." };
  }
  if (url && (url.length > 2_048 || !/^https?:\/\/\S+$/iu.test(url))) {
    return { ok: false, error: "Please enter a valid http or https URL." };
  }

  try {
    const { actor, repository } = await authorizedRepository();
    const id = await repository.createEvent(actor, {
      title: trimmedTitle,
      description,
      startsAt,
      location,
      url,
    });
    refreshCommunity();
    return { ok: true, id };
  } catch {
    console.error("[community-admin]", {
      operation: "create_event",
      status: "failed",
    });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// ── deletePost ──────────────────────────────────────────────────────────────
// Deletes a community post (announcement or discussion). Related comments
// should be cascaded at the DB level; if not, they'll become orphaned rows
// — the orchestrator should ensure the FK has ON DELETE CASCADE.
export async function deletePost(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (typeof id !== "string") {
    return { ok: false, error: "Invalid post." };
  }
  try {
    const { actor, repository } = await authorizedRepository();
    if (!(await repository.deletePost(actor, id))) {
      return { ok: false, error: "That post could not be found." };
    }
    refreshCommunity();
    return { ok: true };
  } catch {
    console.error("[community-admin]", {
      operation: "delete_post",
      status: "failed",
    });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// ── deleteEvent ─────────────────────────────────────────────────────────────
export async function deleteEvent(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (typeof id !== "string") {
    return { ok: false, error: "Invalid event." };
  }
  try {
    const { actor, repository } = await authorizedRepository();
    if (!(await repository.deleteEvent(actor, id))) {
      return { ok: false, error: "That event could not be found." };
    }
    refreshCommunity();
    return { ok: true };
  } catch {
    console.error("[community-admin]", {
      operation: "delete_event",
      status: "failed",
    });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// ── setPinned ───────────────────────────────────────────────────────────────
// Toggles the pinned state of an announcement.
export async function setPinned(
  id: string,
  pinned: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (typeof id !== "string" || typeof pinned !== "boolean") {
    return { ok: false, error: "Invalid pinned state." };
  }
  try {
    const { actor, repository } = await authorizedRepository();
    if (!(await repository.setPinned(actor, id, pinned))) {
      return { ok: false, error: "That announcement could not be found." };
    }
    refreshCommunity();
    return { ok: true };
  } catch {
    console.error("[community-admin]", {
      operation: "set_pinned",
      status: "failed",
    });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
