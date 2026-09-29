import "server-only";

import type { MemberNotificationSnapshot } from "@/lib/member/contract";

export type EmailSendStatus =
  | "sent"
  | "failed"
  | "skipped_disabled"
  | "skipped_no_key";

export type OutboxStatus =
  | "queued"
  | "sending"
  | "sent"
  | "failed"
  | "cancelled";

export type OutboxRecipient = Readonly<{
  to: string;
  vars: Record<string, unknown>;
  entityType?: string;
  entityId?: string;
}>;

export type ClaimedOutboxRow = Readonly<{
  id: string;
  templateKey: string;
  toEmail: string;
  vars: unknown;
  entityType: string | null;
  entityId: string | null;
  attempts: number;
}>;

export type TemplateOverride = Readonly<{
  subject: string | null;
  text_body: string | null;
  html_body: string | null;
  disabled: boolean;
  updated_at: string;
  updated_by: string | null;
}>;

export type EmailSendRecord = Readonly<{
  id: string;
  templateKey: string;
  toEmail: string;
  status: EmailSendStatus;
  error: string | null;
  entityType: string | null;
  entityId: string | null;
  createdAt: string;
}>;

export type OutboxSummaryRecord = Readonly<{
  batchId: string;
  status: OutboxStatus;
  createdAt: string;
}>;

export type OutboxPatch = Readonly<{
  status: OutboxStatus;
  attempts?: number;
  nextAttemptAt?: string | null;
  error?: string | null;
  sentAt?: string | null;
}>;

export interface MessagingRepository {
  enqueueBatch(input: {
    batchId: string;
    templateKey: string;
    recipients: readonly OutboxRecipient[];
    createdBy: string | null;
    scheduledFor: string;
  }): Promise<number>;
  cancelBatch(batchId: string): Promise<number>;
  claimDue(input: {
    now: string;
    stuckBefore: string;
    limit: number;
  }): Promise<{ recovered: number; rows: readonly ClaimedOutboxRow[] }>;
  updateOutbox(id: string, patch: OutboxPatch): Promise<void>;
  recordSend(input: {
    templateKey: string;
    toEmail: string;
    status: EmailSendStatus;
    error: string | null;
    providerMessageId: string | null;
    entityType: string | null;
    entityId: string | null;
  }): Promise<void>;
  getTemplateOverride(templateKey: string): Promise<TemplateOverride | null>;
  saveTemplateOverride(input: {
    templateKey: string;
    subject: string | null;
    textBody: string | null;
    htmlBody: string | null;
    disabled: boolean;
    updatedBy: string;
  }): Promise<void>;
  deleteTemplateOverride(templateKey: string): Promise<void>;
  listPausedTemplateKeys(): Promise<readonly string[]>;
  listSendRecords(input: {
    statuses?: readonly EmailSendStatus[];
    templateKey?: string;
    entityType?: string;
    entityIds?: readonly string[];
    limit: number;
  }): Promise<readonly EmailSendRecord[]>;
  listActiveOutbox(limit: number): Promise<readonly OutboxSummaryRecord[]>;
  countOutbox(status: OutboxStatus): Promise<number>;
  suppressEmail(input: {
    email: string;
    reason: string;
    source: string | null;
  }): Promise<void>;
  isEmailSuppressed(email: string): Promise<boolean>;
  listSuppressedEmails(input: {
    emails?: readonly string[];
    limit: number;
  }): Promise<readonly string[]>;
  createNotification(input: {
    userId: string;
    kind: string;
    title: string;
    body: string | null;
    url: string | null;
  }): Promise<void>;
  notificationSnapshot(userId: string, limit: number): Promise<MemberNotificationSnapshot>;
  markNotificationRead(userId: string, notificationId: string): Promise<void>;
  markAllNotificationsRead(userId: string): Promise<void>;
}

export class MessagingRepositoryError extends Error {
  constructor(
    readonly code:
      | "MESSAGING_CONFIGURATION_INVALID"
      | "MESSAGING_READ_FAILED"
      | "MESSAGING_WRITE_FAILED"
      | "MESSAGING_RESPONSE_INVALID",
    cause?: unknown,
  ) {
    super("The messaging repository operation failed.", { cause });
    this.name = "MessagingRepositoryError";
  }
}
