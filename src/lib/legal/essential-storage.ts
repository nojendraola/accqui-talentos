// An acknowledgement of information, NOT consent for optional tracking.
export const ESSENTIAL_NOTICE_KEY = "accqui_rewards_essential_notice";
export const ESSENTIAL_NOTICE_VERSION = "2026-10-01";
export const ESSENTIAL_NOTICE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
export function validEssentialAcknowledgement(raw: string | null, now: number): boolean {
  if (!raw) return false;
  try {
    const value = JSON.parse(raw);
    return value?.version === ESSENTIAL_NOTICE_VERSION && value?.kind === "notice-only"
      && typeof value.at === "number" && Number.isFinite(value.at)
      && value.at <= now && now - value.at < ESSENTIAL_NOTICE_MAX_AGE_MS;
  } catch { return false; }
}
// Deliberately no optional-consent accessor: no historical blanket choice may
// enable a future optional script. Such a release needs its own purpose gate.
