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

// Server-only: do not import this file from any "use client" module.
import { supabaseAdmin } from "@/lib/supabase/admin";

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
 * Uses the service-role client so it bypasses RLS — this is intentional;
 * the admin or a trusted server action is always the writer.
 *
 * Callers: status-change actions, interview-invite actions, offer actions.
 */
export async function createNotification(
  userId: string,
  n: NotificationPayload,
): Promise<void> {
  try {
    const admin = supabaseAdmin();
    const { error } = await admin.from("notifications").insert({
      user_id: userId,
      kind: n.kind,
      title: n.title,
      body: n.body ?? null,
      url: n.url ?? null,
      // created_at and id use DB defaults; read_at intentionally omitted (null = unread)
    });

    if (error) {
      // Log the failure but never throw — a notification not appearing is
      // far preferable to the primary action failing.
      console.error("[notifications] Failed to insert notification:", {
        userId,
        kind: n.kind,
        error: error.message,
      });
    }
  } catch (err) {
    // Catch anything unexpected (e.g. missing env var) so callers stay safe.
    console.error("[notifications] Unexpected error:", err);
  }
}
