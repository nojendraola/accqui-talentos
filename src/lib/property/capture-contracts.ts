// Pure, server-agnostic types for the capture gate surface.
//
// These types describe the public contract — inputs, outcomes and session views —
// shared between server actions (capture-actions.ts), the bearer route, the service
// implementation and client components. No server-only imports, no business logic.

export interface CaptureSessionView {
  id: string;
  expiresAt: string;
  minutesRemaining: number;
}

export type ProximityOutcome =
  | { kind: "PASSED"; message: string; session: CaptureSessionView }
  | {
      kind: "FAILED_ACCURACY" | "FAILED_DISTANCE" | "NO_ANCHOR" | "PERMISSION_DENIED";
      message: string;
    }
  | {
      kind: "NOT_ELIGIBLE" | "FEATURE_DISABLED" | "RATE_LIMITED" | "UNAVAILABLE" | "INTERNAL_ERROR";
      message: string;
    };

export type RecordPermissionDeniedResult =
  | { kind: "RECORDED" }
  | { kind: "FEATURE_DISABLED" }
  | { kind: "NOT_ELIGIBLE" }
  | { kind: "RATE_LIMITED" }
  | { kind: "UNAVAILABLE" }
  | { kind: "INTERNAL_ERROR" };

export type CloseSessionResult =
  | { kind: "CLOSED" }
  | { kind: "NONE" }
  | { kind: "NOT_ELIGIBLE" }
  | { kind: "UNAVAILABLE" }
  | { kind: "INTERNAL_ERROR" };

export interface VerifyProximityInput {
  inspectionId: string;
  deviceLatitude: number;
  deviceLongitude: number;
  reportedAccuracyMetres: number;
  /** Device clock. Stored as a claim; never used to decide anything. */
  clientObservedAt?: string;
}

/**
 * Tagged result for actor-aware session lookup.
 *
 * Callers that can surface a 503 (bearer route) use the full union.
 * Cookie-backed server actions intentionally collapse UNAVAILABLE to null
 * because the UI has no 503 path — see getActiveCaptureSession in capture-actions.ts.
 */
export type GetSessionResult =
  | { kind: "ACTIVE"; session: CaptureSessionView }
  | { kind: "NONE" }
  | { kind: "UNAVAILABLE" };
