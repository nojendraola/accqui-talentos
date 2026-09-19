import "server-only";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export type MemberActor = Readonly<{
  /** UUID obtained only after server-side browser identity verification. */
  userId: string;
}>;

export type MemberNotification = Readonly<{
  id: string;
  kind: string;
  title: string;
  body: string | null;
  url: string | null;
  readAt: string | null;
  createdAt: string;
}>;

export type MemberNotificationSnapshot = Readonly<{
  notifications: readonly MemberNotification[];
  unreadCount: number;
}>;

export type MemberBetaLevel =
  | "bronze"
  | "silver"
  | "gold"
  | "founding_tester";

export type MemberBetaTester = Readonly<{
  level: MemberBetaLevel;
  bugsFound: number;
  feedbackCount: number;
  suggestions: number;
  joinedAt: string;
}>;

export type MemberFeatureRequest = Readonly<{
  id: string;
  title: string;
  description: string | null;
  votes: number;
  status: string;
  createdAt: string;
}>;

export interface MemberReadRepository {
  getNotificationSnapshot(
    actor: MemberActor,
    limit: number,
  ): Promise<MemberNotificationSnapshot>;
  getBetaTester(actor: MemberActor): Promise<MemberBetaTester | null>;
  listFeatureRequests(
    actor?: MemberActor,
  ): Promise<readonly MemberFeatureRequest[]>;
}

export type MemberRepositoryErrorCode =
  | "MEMBER_ACTOR_INVALID"
  | "MEMBER_NOTIFICATION_ID_INVALID"
  | "MEMBER_NOTIFICATION_LIMIT_INVALID"
  | "MEMBER_SOURCE_READ_FAILED"
  | "MEMBER_TARGET_READ_FAILED"
  | "MEMBER_TARGET_RESPONSE_INVALID"
  | "MEMBER_SHADOW_CONFIGURATION_INVALID";

export class MemberRepositoryError extends Error {
  constructor(
    readonly code: MemberRepositoryErrorCode,
    cause?: unknown,
  ) {
    super("The member read repository operation failed.", { cause });
    this.name = "MemberRepositoryError";
  }
}

function canonicalUuid(
  value: string,
  code: "MEMBER_ACTOR_INVALID" | "MEMBER_NOTIFICATION_ID_INVALID",
): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized) || normalized === NIL_UUID) {
    throw new MemberRepositoryError(code);
  }
  return normalized;
}

export function canonicalMemberActorId(actor: MemberActor): string {
  return canonicalUuid(actor.userId, "MEMBER_ACTOR_INVALID");
}

export function canonicalMemberNotificationId(value: string): string {
  return canonicalUuid(value, "MEMBER_NOTIFICATION_ID_INVALID");
}

export function canonicalNotificationLimit(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 50) {
    throw new MemberRepositoryError("MEMBER_NOTIFICATION_LIMIT_INVALID");
  }
  return value;
}

export function memberTimestamp(
  value: Date | string,
  provider: "source" | "target",
): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new MemberRepositoryError(
      provider === "source"
        ? "MEMBER_SOURCE_READ_FAILED"
        : "MEMBER_TARGET_RESPONSE_INVALID",
    );
  }
  return parsed.toISOString();
}

export function memberNonNegativeInteger(
  value: number,
  provider: "source" | "target",
): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MemberRepositoryError(
      provider === "source"
        ? "MEMBER_SOURCE_READ_FAILED"
        : "MEMBER_TARGET_RESPONSE_INVALID",
    );
  }
  return value;
}
