import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/types";
import {
  canonicalMemberActorId,
  canonicalMemberNotificationId,
  canonicalNotificationLimit,
  memberNonNegativeInteger,
  memberTimestamp,
} from "@/lib/member/contract";
import type {
  ClaimedOutboxRow,
  EmailSendStatus,
  MessagingRepository,
  OutboxStatus,
  OutboxPatch,
  TemplateOverride,
} from "./contract";
import { MessagingRepositoryError } from "./contract";

function failure(kind: "read" | "write", cause: unknown): MessagingRepositoryError {
  return new MessagingRepositoryError(
    kind === "read" ? "MESSAGING_READ_FAILED" : "MESSAGING_WRITE_FAILED",
    cause,
  );
}

export class SupabaseMessagingRepository implements MessagingRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async enqueueBatch(input: Parameters<MessagingRepository["enqueueBatch"]>[0]) {
    const rows = input.recipients.map((recipient) => ({
      template_key: input.templateKey,
      to_email: recipient.to,
      vars: recipient.vars as Json,
      status: "queued" as const,
      batch_id: input.batchId,
      entity_type: recipient.entityType ?? null,
      entity_id: recipient.entityId ?? null,
      scheduled_for: input.scheduledFor,
      created_by: input.createdBy,
    }));
    const { data, error } = await this.db.from("email_outbox").insert(rows).select("id");
    if (error) throw failure("write", error);
    return data?.length ?? 0;
  }

  async cancelBatch(batchId: string) {
    const { data, error } = await this.db
      .from("email_outbox")
      .update({ status: "cancelled" })
      .eq("batch_id", batchId)
      .eq("status", "queued")
      .select("id");
    if (error) throw failure("write", error);
    return data?.length ?? 0;
  }

  async claimDue(input: Parameters<MessagingRepository["claimDue"]>[0]) {
    const { data: recoveredRows, error: recoverError } = await this.db
      .from("email_outbox")
      .update({ status: "queued" })
      .eq("status", "sending")
      .or(`next_attempt_at.is.null,next_attempt_at.lt.${input.stuckBefore}`)
      .select("id");
    if (recoverError) throw failure("write", recoverError);

    const { data: due, error: dueError } = await this.db
      .from("email_outbox")
      .select("id")
      .eq("status", "queued")
      .lte("scheduled_for", input.now)
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${input.now}`)
      .order("scheduled_for", { ascending: true })
      .limit(input.limit);
    if (dueError) throw failure("read", dueError);
    if (!due?.length) return { recovered: recoveredRows?.length ?? 0, rows: [] };

    const { data, error } = await this.db
      .from("email_outbox")
      .update({ status: "sending", next_attempt_at: input.now })
      .in("id", due.map((row) => row.id))
      .eq("status", "queued")
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${input.now}`)
      .select("id,template_key,to_email,vars,entity_type,entity_id,attempts");
    if (error) throw failure("write", error);
    const rows: ClaimedOutboxRow[] = (data ?? []).map((row) => ({
      id: row.id,
      templateKey: row.template_key,
      toEmail: row.to_email,
      vars: row.vars,
      entityType: row.entity_type,
      entityId: row.entity_id,
      attempts: row.attempts,
    }));
    return { recovered: recoveredRows?.length ?? 0, rows };
  }

  async updateOutbox(id: string, patch: OutboxPatch) {
    const values: Database["public"]["Tables"]["email_outbox"]["Update"] = {
      status: patch.status,
    };
    if (patch.attempts !== undefined) values.attempts = patch.attempts;
    if (patch.nextAttemptAt !== undefined) values.next_attempt_at = patch.nextAttemptAt;
    if (patch.error !== undefined) values.error = patch.error;
    if (patch.sentAt !== undefined) values.sent_at = patch.sentAt;
    const { error } = await this.db.from("email_outbox").update(values).eq("id", id);
    if (error) throw failure("write", error);
  }

  async recordSend(input: Parameters<MessagingRepository["recordSend"]>[0]) {
    const { error } = await this.db.from("email_sends").insert({
      template_key: input.templateKey,
      to_email: input.toEmail,
      status: input.status,
      error: input.error,
      resend_id: input.providerMessageId,
      entity_type: input.entityType,
      entity_id: input.entityId,
    });
    if (error) throw failure("write", error);
  }

  async getTemplateOverride(templateKey: string): Promise<TemplateOverride | null> {
    const { data, error } = await this.db
      .from("email_template_overrides")
      .select("subject,text_body,html_body,disabled,updated_at,updated_by")
      .eq("template_key", templateKey)
      .maybeSingle();
    if (error) throw failure("read", error);
    return data;
  }

  async saveTemplateOverride(input: Parameters<MessagingRepository["saveTemplateOverride"]>[0]) {
    const { error } = await this.db.from("email_template_overrides").upsert({
      template_key: input.templateKey,
      subject: input.subject,
      text_body: input.textBody,
      html_body: input.htmlBody,
      disabled: input.disabled,
      updated_by: input.updatedBy,
      updated_at: new Date().toISOString(),
    }, { onConflict: "template_key" });
    if (error) throw failure("write", error);
  }

  async deleteTemplateOverride(templateKey: string) {
    const { error } = await this.db
      .from("email_template_overrides")
      .delete()
      .eq("template_key", templateKey);
    if (error) throw failure("write", error);
  }

  async listPausedTemplateKeys() {
    const { data, error } = await this.db
      .from("email_template_overrides")
      .select("template_key")
      .eq("disabled", true)
      .order("template_key", { ascending: true });
    if (error) throw failure("read", error);
    return (data ?? []).map((row) => row.template_key);
  }

  async listSendRecords(input: Parameters<MessagingRepository["listSendRecords"]>[0]) {
    let query = this.db
      .from("email_sends")
      .select("id,template_key,to_email,status,error,entity_type,entity_id,created_at");
    if (input.statuses?.length) query = query.in("status", [...input.statuses]);
    if (input.templateKey) query = query.eq("template_key", input.templateKey);
    if (input.entityType) query = query.eq("entity_type", input.entityType);
    if (input.entityIds?.length) query = query.in("entity_id", [...input.entityIds]);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(input.limit);
    if (error) throw failure("read", error);
    return (data ?? []).map((row) => ({
      id: row.id,
      templateKey: row.template_key,
      toEmail: row.to_email,
      status: row.status as EmailSendStatus,
      error: row.error,
      entityType: row.entity_type,
      entityId: row.entity_id,
      createdAt: row.created_at,
    }));
  }

  async listActiveOutbox(limit: number) {
    const { data, error } = await this.db
      .from("email_outbox")
      .select("batch_id,status,created_at")
      .in("status", ["queued", "sending", "failed"])
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) throw failure("read", error);
    return (data ?? []).map((row) => ({
      batchId: row.batch_id,
      status: row.status as OutboxStatus,
      createdAt: row.created_at,
    }));
  }

  async countOutbox(status: Parameters<MessagingRepository["countOutbox"]>[0]) {
    const { count, error } = await this.db
      .from("email_outbox")
      .select("id", { count: "exact", head: true })
      .eq("status", status);
    if (error) throw failure("read", error);
    return count ?? 0;
  }

  async suppressEmail(input: Parameters<MessagingRepository["suppressEmail"]>[0]) {
    const { error } = await this.db.from("email_suppressions").upsert(
      { email: input.email, reason: input.reason, source: input.source },
      { onConflict: "email", ignoreDuplicates: true },
    );
    if (error) throw failure("write", error);
  }

  async isEmailSuppressed(email: string) {
    const { data, error } = await this.db
      .from("email_suppressions")
      .select("email")
      .eq("email", email)
      .maybeSingle();
    if (error) throw failure("read", error);
    return data !== null;
  }

  async listSuppressedEmails(input: Parameters<MessagingRepository["listSuppressedEmails"]>[0]) {
    let query = this.db.from("email_suppressions").select("email");
    if (input.emails?.length) query = query.in("email", [...input.emails]);
    const { data, error } = await query.order("email", { ascending: true }).limit(input.limit);
    if (error) throw failure("read", error);
    return (data ?? []).map((row) => row.email);
  }

  async createNotification(input: Parameters<MessagingRepository["createNotification"]>[0]) {
    const userId = canonicalMemberActorId({ userId: input.userId });
    const { error } = await this.db.from("notifications").insert({
      user_id: userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      url: input.url,
    });
    if (error) throw failure("write", error);
  }

  async notificationSnapshot(userIdInput: string, requestedLimit: number) {
    const userId = canonicalMemberActorId({ userId: userIdInput });
    const limit = canonicalNotificationLimit(requestedLimit);
    const unreadPromise = this.db
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .is("read_at", null);
    const listPromise = limit > 0
      ? this.db
          .from("notifications")
          .select("id,kind,title,body,url,read_at,created_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit)
      : Promise.resolve({ data: [], error: null });
    const [unread, list] = await Promise.all([unreadPromise, listPromise]);
    if (unread.error) throw failure("read", unread.error);
    if (list.error) throw failure("read", list.error);
    return {
      notifications: (list.data ?? []).map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        body: row.body,
        url: row.url,
        readAt: row.read_at ? memberTimestamp(row.read_at, "source") : null,
        createdAt: memberTimestamp(row.created_at, "source"),
      })),
      unreadCount: memberNonNegativeInteger(unread.count ?? 0, "source"),
    };
  }

  async markNotificationRead(userIdInput: string, notificationIdInput: string) {
    const userId = canonicalMemberActorId({ userId: userIdInput });
    const notificationId = canonicalMemberNotificationId(notificationIdInput);
    const { error } = await this.db
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", notificationId)
      .eq("user_id", userId)
      .is("read_at", null);
    if (error) throw failure("write", error);
  }

  async markAllNotificationsRead(userIdInput: string) {
    const userId = canonicalMemberActorId({ userId: userIdInput });
    const { error } = await this.db
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", userId)
      .is("read_at", null);
    if (error) throw failure("write", error);
  }
}
