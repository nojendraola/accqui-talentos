// Geolocation seam.
//
// One place that touches navigator.geolocation, so components take a provider
// and tests inject a fake. Deliberately thin — this is a seam, not a framework.
//
// The browser NEVER decides anything here. It obtains a fix and hands it to the
// server; the server owns the decision.

export type GeoFailureKind =
  | "PERMISSION_DENIED"
  | "POSITION_UNAVAILABLE"
  | "TIMEOUT"
  | "UNSUPPORTED";

export type GeoResult =
  | {
      ok: true;
      latitude: number;
      longitude: number;
      accuracyMetres: number;
      /** Device clock. A claim, not something the server trusts. */
      observedAt: string;
    }
  | { ok: false; kind: GeoFailureKind };

export interface GeolocationProvider {
  isSupported(): boolean;
  getCurrentPosition(): Promise<GeoResult>;
}

/**
 * Options, chosen rather than defaulted:
 *
 * enableHighAccuracy — we are deciding whether someone is at a specific
 *   building; a coarse network fix is exactly what the accuracy gate rejects,
 *   so asking for the good one up front avoids a guaranteed failure.
 *
 * timeout 20s — a cold GPS fix indoors genuinely can take this long. Shorter
 *   would fail people who would have succeeded.
 *
 * maximumAge 0 — NEVER accept a cached position. A cached fix could be from a
 *   different place entirely, which would let someone pass a proximity check
 *   from wherever they last used the app. This is the security-relevant one.
 */
export const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 20_000,
  maximumAge: 0,
};

function mapError(code: number): GeoFailureKind {
  // 1 PERMISSION_DENIED, 2 POSITION_UNAVAILABLE, 3 TIMEOUT
  if (code === 1) return "PERMISSION_DENIED";
  if (code === 3) return "TIMEOUT";
  return "POSITION_UNAVAILABLE";
}

export const browserGeolocationProvider: GeolocationProvider = {
  isSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.geolocation?.getCurrentPosition === "function"
    );
  },

  getCurrentPosition(): Promise<GeoResult> {
    if (!this.isSupported()) {
      return Promise.resolve({ ok: false, kind: "UNSUPPORTED" });
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            ok: true,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMetres: pos.coords.accuracy,
            observedAt: new Date(pos.timestamp).toISOString(),
          }),
        // The raw GeolocationPositionError message is deliberately dropped: it
        // is browser-specific, occasionally chatty, and of no use to a renter.
        // Only the coded kind travels onward.
        (err) => resolve({ ok: false, kind: mapError(err.code) }),
        GEOLOCATION_OPTIONS,
      );
    });
  },
};
