// URL normalisation — used by the application wizard's link fields and the
// server-side draft action. Goal: be lenient on input, strict on output.
//
// Real users paste links in many shapes. Strict HTML5 `<input type="url">`
// validation rejected things like `linkedin.com/in/me` (no protocol),
// `www.linkedin.com/in/me`, ` https://linkedin.com/in/me ` (whitespace),
// even `@johndoe` for socials. That was a real friction point — the user
// reported "LinkedIn says invalid" when their link was perfectly fine to
// a human.
//
// This helper:
//   • trims whitespace
//   • adds `https://` if the input doesn't already declare a protocol
//   • for socials, accepts bare handles like `@johndoe` and constructs the URL
//   • validates the result via the URL constructor
//   • returns `null` for an empty string (no error — the field is optional)
//   • returns `{ error }` for genuinely malformed input
//
// Pure function, no side effects. Safe to call from client + server.

export type Platform = "linkedin" | "github" | "twitter" | "x" | "portfolio";

const PLATFORM_HOST: Record<Platform, string> = {
  linkedin: "https://linkedin.com/in/",
  github: "https://github.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  portfolio: "",
};

export interface NormalizeResult {
  /** The cleaned URL, or null when the input was empty. */
  url: string | null;
  /** A user-friendly error message when the URL is genuinely malformed. */
  error?: string;
}

/**
 * Normalise a URL field. `platform` provides the smarts for bare-handle pastes
 * (e.g. `@nojendraola` for twitter → `https://x.com/nojendraola`).
 * Pass `"portfolio"` (or omit) for a generic URL.
 */
export function normalizeUrl(input: string, platform: Platform = "portfolio"): NormalizeResult {
  const raw = (input ?? "").trim();
  if (!raw) return { url: null };

  // Bare handle: `@something` or just `something` for a known platform
  if (platform !== "portfolio") {
    const handleMatch = raw.match(/^@?([A-Za-z0-9_.-]+)$/);
    if (handleMatch) {
      const handle = handleMatch[1].replace(/^@+/, "");
      return tryParse(PLATFORM_HOST[platform] + handle);
    }
  }

  // Prepend https:// if missing (common paste pattern: `linkedin.com/in/foo`)
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return tryParse(withProtocol);
}

function tryParse(candidate: string): NormalizeResult {
  try {
    const parsed = new URL(candidate);
    // Strip any trailing slash for visual consistency in stored values
    const cleaned =
      parsed.toString().replace(/\/$/, "") +
      (parsed.search || "") +
      (parsed.hash || "");
    return { url: cleaned };
  } catch {
    return { url: null, error: "That doesn't look quite right — try the full link." };
  }
}
