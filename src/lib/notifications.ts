"use server";

/**
 * Server-only helper for creating in-app notifications.
 *
 * Call this from other server actions whenever you want to notify a user,
 * for example:
 *   - Status changes (application_status updates in admin actions)
 *   - Interview invitations / bookings
 *   - Offer or task-sent events
 *
 * Example usage inside any server action:
 *
 *   import { createNotification } from "@/lib/notifications";
 *
 *   await createNotification(userId, {
 *     kind: "status",
 *     title: "Your application has been shortlisted",
 *     body: "We'd like to take things further. Look out for next steps.",
 *     url: "/portal",
 *   });
 *
 * Notifications are non-critical — errors are logged, never re-thrown, so
 * a notification failure never blocks the primary action (e.g. a status save).
 */

import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { canonicalMemberNotificationId } from "@/lib/member/contract";
import type { MemberNotificationSnapshot } from "@/lib/member";
import { messagingRepository } from "@/lib/messaging";

export interface NotificationPayload {
  /** Short machine-readable category, e.g. "status", "interview", "offer". */
  kind: string;
  /** Brief, human-readable headline (rendered as the notification title). */
  title: string;
  /** Optional supporting detail (one or two sentences at most). */
  body?: string;
  /** Optional internal URL to navigate to on click, e.g. "/portal". */
  url?: string;
}

/**
 * Insert a notification row for the given user.
 *
 * Uses the selected trusted server repository. In GCP mode, writes pass only
 * through the execute-only messaging contract; clients never receive database
 * credentials or direct table access.
 *
 * Callers: status-change actions, interview-invite actions, offer actions.
 */
export async function createNotification(
  userId: string,
  n: NotificationPayload,
): Promise<void> {
  try {
    await messagingRepository().createNotification({
      userId,
      kind: n.kind,
      title: n.title,
      body: n.body ?? null,
      url: n.url ?? null,
    });
  } catch {
    // Catch anything unexpected (e.g. missing env var) so callers stay safe.
    console.error("[notifications] unexpected write failure", {
      status: "MESSAGING_WRITE_UNAVAILABLE",
    });
  }
}

type NotificationReadResult =
  | { ok: true; snapshot: MemberNotificationSnapshot }
  | { ok: false; reason: "signed-out" | "unavailable" };

async function verifiedNotificationActor() {
  const identity = await currentBrowserIdentity();
  return identity.ok ? { userId: identity.identity.userId } : null;
}

export async function loadNotificationSnapshot(
  limit: number,
): Promise<NotificationReadResult> {
  const actor = await verifiedNotificationActor();
  if (!actor) return { ok: false, reason: "signed-out" };
  try {
    return {
      ok: true,
      snapshot: await messagingRepository().notificationSnapshot(actor.userId, limit),
    };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function markNotificationRead(
  notificationId: string,
): Promise<{ ok: boolean }> {
  const actor = await verifiedNotificationActor();
  if (!actor) return { ok: false };
  let id: string;
  try {
    id = canonicalMemberNotificationId(notificationId);
  } catch {
    return { ok: false };
  }
  try {
    await messagingRepository().markNotificationRead(actor.userId, id);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function markAllNotificationsRead(): Promise<{ ok: boolean }> {
  const actor = await verifiedNotificationActor();
  if (!actor) return { ok: false };
  try {
    await messagingRepository().markAllNotificationsRead(actor.userId);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
