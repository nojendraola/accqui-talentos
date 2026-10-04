import "server-only";

import type { QueryResultRow } from "pg";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import {
  canonicalMemberActorId,
  canonicalMemberNotificationId,
  canonicalNotificationLimit,
  memberNonNegativeInteger,
  memberTimestamp,
} from "@/lib/member/contract";
import type {
  ClaimedOutboxRow,
  MessagingRepository,
  OutboxPatch,
  TemplateOverride,
} from "./contract";
import { MessagingRepositoryError } from "./contract";
import { MarketingBoundaryError, marketingEmail } from "./marketing-contract";

type CountRow = QueryResultRow & { count: number };
type BoolRow = QueryResultRow & { value: boolean };

function one<Row>(rows: readonly Row[]): Row {
  if (rows.length !== 1) {
    throw new MessagingRepositoryError("MESSAGING_RESPONSE_INVALID");
  }
  return rows[0] as Row;
}

function writeError(cause: unknown): MessagingRepositoryError {
  return cause instanceof MessagingRepositoryError
    ? cause
    : new MessagingRepositoryError("MESSAGING_WRITE_FAILED", cause);
}

function readError(cause: unknown): MessagingRepositoryError {
  return cause instanceof MessagingRepositoryError
    ? cause
    : new MessagingRepositoryError("MESSAGING_READ_FAILED", cause);
}

export class CloudSqlMessagingRepository implements MessagingRepository {
  constructor(private readonly db: PlatformSqlExecutor) {}

  async marketingSuppressionStatus(email: string): Promise<{ contractVersion: 1; suppressed: boolean }> {
    try {
      const result = await this.db.query<QueryResultRow & { contract_version: number; suppressed: boolean }>(
        "SELECT * FROM accqui_runtime.messaging_marketing_suppression_status($1::text)", [marketingEmail(email)],
      );
      const row = one(result.rows);
      if (row.contract_version !== 1 || typeof row.suppressed !== "boolean") throw new MarketingBoundaryError();
      return { contractVersion: 1, suppressed: row.suppressed };
    } catch { throw new MarketingBoundaryError(); }
  }

  async suppressMarketingEmail(email: string): Promise<void> {
    try {
      // A versioned, atomic GCP function, NOT the legacy/global suppress helper.
      // It must refuse a partial migration that still blocks essential mail.
      const result = await this.db.query<QueryResultRow & { contract_version: number; suppressed: boolean }>(
        "SELECT * FROM accqui_runtime.messaging_suppress_marketing_email($1::text)", [marketingEmail(email)],
      );
      const row = one(result.rows);
      if (row.contract_version !== 1 || row.suppressed !== true) throw new MarketingBoundaryError();
    } catch { throw new MarketingBoundaryError(); }
  }

  async enqueueBatch(input: Parameters<MessagingRepository["enqueueBatch"]>[0]) {
    try {
      const recipients = input.recipients.map((recipient) => ({
        to_email: recipient.to,
        vars: recipient.vars,
        entity_type: recipient.entityType ?? null,
        entity_id: recipient.entityId ?? null,
      }));
      const result = await this.db.query<CountRow>(
        "SELECT accqui_runtime.messaging_enqueue_batch($1::uuid,$2::text,$3::jsonb,$4::uuid,$5::timestamptz)::integer AS count",
        [input.batchId, input.templateKey, JSON.stringify(recipients), input.createdBy, input.scheduledFor],
      );
      return memberNonNegativeInteger(one(result.rows).count, "target");
    } catch (error) {
      throw writeError(error);
    }
  }

  async cancelBatch(batchId: string) {
    try {
      const result = await this.db.query<CountRow>(
        "SELECT accqui_runtime.messaging_cancel_batch($1::uuid)::integer AS count",
        [batchId],
      );
      return memberNonNegativeInteger(one(result.rows).count, "target");
    } catch (error) {
      throw writeError(error);
    }
  }

  async claimDue(input: Parameters<MessagingRepository["claimDue"]>[0]) {
    type Row = QueryResultRow & {
      recovered_count: number;
      id: string | null;
      template_key: string | null;
      to_email: string | null;
      vars: unknown;
      entity_type: string | null;
      entity_id: string | null;
      attempts: number | null;
    };
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_claim_due($1::timestamptz,$2::timestamptz,$3::integer)",
        [input.now, input.stuckBefore, input.limit],
      );
      const recovered = result.rows[0]
        ? memberNonNegativeInteger(result.rows[0].recovered_count, "target")
        : 0;
      const rows: ClaimedOutboxRow[] = [];
      for (const row of result.rows) {
        if (!row.id) continue;
        if (!row.template_key || !row.to_email || row.attempts == null) {
          throw new MessagingRepositoryError("MESSAGING_RESPONSE_INVALID");
        }
        rows.push({
          id: row.id,
          templateKey: row.template_key,
          toEmail: row.to_email,
          vars: row.vars,
          entityType: row.entity_type,
          entityId: row.entity_id,
          attempts: memberNonNegativeInteger(row.attempts, "target"),
        });
      }
      return { recovered, rows };
    } catch (error) {
      throw writeError(error);
    }
  }

  async updateOutbox(id: string, patch: OutboxPatch) {
    try {
      const result = await this.db.query<BoolRow>(
        "SELECT accqui_runtime.messaging_update_outbox($1::uuid,$2::text,$3::integer,$4::timestamptz,$5::text,$6::timestamptz) AS value",
        [
          id,
          patch.status,
          patch.attempts ?? null,
          patch.nextAttemptAt ?? null,
          patch.error ?? null,
          patch.sentAt ?? null,
        ],
      );
      if (!one(result.rows).value) {
        throw new MessagingRepositoryError("MESSAGING_WRITE_FAILED");
      }
    } catch (error) {
      throw writeError(error);
    }
  }

  async recordSend(input: Parameters<MessagingRepository["recordSend"]>[0]) {
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_record_send($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::uuid)",
        [input.templateKey, input.toEmail, input.status, input.error, input.providerMessageId, input.entityType, input.entityId],
      );
    } catch (error) {
      throw writeError(error);
    }
  }

  async getTemplateOverride(templateKey: string): Promise<TemplateOverride | null> {
    type Row = QueryResultRow & TemplateOverride;
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_template_override($1::text)",
        [templateKey],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        ...row,
        updated_at: memberTimestamp(row.updated_at, "target"),
      };
    } catch (error) {
      throw readError(error);
    }
  }

  async saveTemplateOverride(input: Parameters<MessagingRepository["saveTemplateOverride"]>[0]) {
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_save_template_override($1::text,$2::text,$3::text,$4::text,$5::boolean,$6::uuid)",
        [input.templateKey, input.subject, input.textBody, input.htmlBody, input.disabled, input.updatedBy],
      );
    } catch (error) {
      throw writeError(error);
    }
  }

  async deleteTemplateOverride(templateKey: string) {
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_delete_template_override($1::text)",
        [templateKey],
      );
    } catch (error) {
      throw writeError(error);
    }
  }

  async listPausedTemplateKeys() {
    type Row = QueryResultRow & { template_key: string };
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_paused_template_keys()",
        [],
      );
      return result.rows.map((row) => row.template_key);
    } catch (error) {
      throw readError(error);
    }
  }

  async listSendRecords(input: Parameters<MessagingRepository["listSendRecords"]>[0]) {
    type Row = QueryResultRow & {
      id: string;
      template_key: string;
      to_email: string;
      status: "sent" | "failed" | "skipped_disabled" | "skipped_no_key";
      error: string | null;
      entity_type: string | null;
      entity_id: string | null;
      created_at: Date | string;
    };
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_list_sends($1::text[],$2::text,$3::text,$4::uuid[],$5::integer)",
        [input.statuses?.length ? input.statuses : null, input.templateKey ?? null, input.entityType ?? null, input.entityIds?.length ? input.entityIds : null, input.limit],
      );
      return result.rows.map((row) => ({
        id: row.id,
        templateKey: row.template_key,
        toEmail: row.to_email,
        status: row.status,
        error: row.error,
        entityType: row.entity_type,
        entityId: row.entity_id,
        createdAt: memberTimestamp(row.created_at, "target"),
      }));
    } catch (error) {
      throw readError(error);
    }
  }

  async listActiveOutbox(limit: number) {
    type Row = QueryResultRow & {
      batch_id: string;
      status: "queued" | "sending" | "failed";
      created_at: Date | string;
    };
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_list_active_outbox($1::integer)",
        [limit],
      );
      return result.rows.map((row) => ({
        batchId: row.batch_id,
        status: row.status,
        createdAt: memberTimestamp(row.created_at, "target"),
      }));
    } catch (error) {
      throw readError(error);
    }
  }

  async countOutbox(status: Parameters<MessagingRepository["countOutbox"]>[0]) {
    try {
      const result = await this.db.query<CountRow>(
        "SELECT accqui_runtime.messaging_count_outbox($1::text)::integer AS count",
        [status],
      );
      return memberNonNegativeInteger(one(result.rows).count, "target");
    } catch (error) {
      throw readError(error);
    }
  }

  async suppressEmail(input: Parameters<MessagingRepository["suppressEmail"]>[0]) {
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_suppress_email($1::text,$2::text,$3::text)",
        [input.email, input.reason, input.source],
      );
    } catch (error) {
      throw writeError(error);
    }
  }

  async isEmailSuppressed(email: string) {
    try {
      const result = await this.db.query<BoolRow>(
        "SELECT accqui_runtime.messaging_is_suppressed($1::text) AS value",
        [email],
      );
      return one(result.rows).value;
    } catch (error) {
      throw readError(error);
    }
  }

  async listSuppressedEmails(input: Parameters<MessagingRepository["listSuppressedEmails"]>[0]) {
    type Row = QueryResultRow & { email: string };
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_list_suppressions($1::text[],$2::integer)",
        [input.emails?.length ? input.emails : null, input.limit],
      );
      return result.rows.map((row) => row.email);
    } catch (error) {
      throw readError(error);
    }
  }

  async createNotification(input: Parameters<MessagingRepository["createNotification"]>[0]) {
    const userId = canonicalMemberActorId({ userId: input.userId });
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_create_notification($1::uuid,$2::text,$3::text,$4::text,$5::text)",
        [userId, input.kind, input.title, input.body, input.url],
      );
    } catch (error) {
      throw writeError(error);
    }
  }

  async notificationSnapshot(userIdInput: string, requestedLimit: number) {
    type Row = QueryResultRow & {
      notifications: Array<{
        id: string;
        kind: string;
        title: string;
        body: string | null;
        url: string | null;
        read_at: string | null;
        created_at: string;
      }>;
      unread_count: number;
    };
    const userId = canonicalMemberActorId({ userId: userIdInput });
    const limit = canonicalNotificationLimit(requestedLimit);
    try {
      const result = await this.db.query<Row>(
        "SELECT * FROM accqui_runtime.messaging_notification_snapshot($1::uuid,$2::integer)",
        [userId, limit],
      );
      const row = one(result.rows);
      return {
        notifications: row.notifications.map((notification) => ({
          id: notification.id,
          kind: notification.kind,
          title: notification.title,
          body: notification.body,
          url: notification.url,
          readAt: notification.read_at
            ? memberTimestamp(notification.read_at, "target")
            : null,
          createdAt: memberTimestamp(notification.created_at, "target"),
        })),
        unreadCount: memberNonNegativeInteger(row.unread_count, "target"),
      };
    } catch (error) {
      throw readError(error);
    }
  }

  async markNotificationRead(userIdInput: string, notificationIdInput: string) {
    const userId = canonicalMemberActorId({ userId: userIdInput });
    const notificationId = canonicalMemberNotificationId(notificationIdInput);
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_mark_notification_read($1::uuid,$2::uuid)",
        [userId, notificationId],
      );
    } catch (error) {
      throw writeError(error);
    }
  }

  async markAllNotificationsRead(userIdInput: string) {
    const userId = canonicalMemberActorId({ userId: userIdInput });
    try {
      await this.db.query(
        "SELECT accqui_runtime.messaging_mark_all_notifications_read($1::uuid)",
        [userId],
      );
    } catch (error) {
      throw writeError(error);
    }
  }
}
