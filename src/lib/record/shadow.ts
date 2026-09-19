import "server-only";

import { isDeepStrictEqual } from "node:util";
import type {
  RecordActor,
  RecordInvitationPreview,
  RecordReadRepository,
  RenterRecordSnapshot,
} from "./contract";

export type RecordShadowOperation = "renter_record" | "invitation_preview";
export type RecordShadowStatus = "MATCH" | "MISMATCH" | "SHADOW_UNAVAILABLE";
export type RecordShadowEvent = Readonly<{
  domain: "MOVE_IN_RECORD_READS";
  operation: RecordShadowOperation;
  status: RecordShadowStatus;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
}>;
export type RecordShadowObserver = (event: RecordShadowEvent) => void;

function defaultObserver(event: RecordShadowEvent): void {
  // Closed vocabulary only: no actor, token, email, address, path or error.
  console.info("[move-in-record-shadow]", event);
}

/** Supabase always wins; the Cloud SQL result is used only for parity status. */
export class ShadowRecordReadRepository implements RecordReadRepository {
  constructor(
    private readonly authoritative: RecordReadRepository,
    private readonly shadow: RecordReadRepository,
    private readonly observe: RecordShadowObserver = defaultObserver,
  ) {}

  private async compare<Result>(
    operation: RecordShadowOperation,
    authoritativeRead: () => Promise<Result>,
    shadowRead: () => Promise<Result>,
  ): Promise<Result> {
    const authoritative = await authoritativeRead();
    let status: RecordShadowStatus;
    try {
      status = isDeepStrictEqual(authoritative, await shadowRead())
        ? "MATCH"
        : "MISMATCH";
    } catch {
      status = "SHADOW_UNAVAILABLE";
    }
    this.observe({
      domain: "MOVE_IN_RECORD_READS",
      operation,
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    });
    return authoritative;
  }

  getRenterRecord(actor: RecordActor): Promise<RenterRecordSnapshot> {
    return this.compare(
      "renter_record",
      () => this.authoritative.getRenterRecord(actor),
      () => this.shadow.getRenterRecord(actor),
    );
  }

  getInvitationByTokenHash(
    tokenHash: string,
  ): Promise<RecordInvitationPreview | null> {
    return this.compare(
      "invitation_preview",
      () => this.authoritative.getInvitationByTokenHash(tokenHash),
      () => this.shadow.getInvitationByTokenHash(tokenHash),
    );
  }
}
