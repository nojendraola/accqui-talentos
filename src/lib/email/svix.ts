// Svix webhook signature verification (the scheme Resend uses), done with
// node:crypto so we need no `svix` dependency.
//
// The signed content is `${id}.${timestamp}.${body}`. The secret is
// `whsec_<base64>` (we HMAC with the decoded bytes). The svix-signature header
// is a space-separated list of `v1,<base64sig>` entries; the request is valid
// if ANY entry matches (Svix sends more than one during secret rotation).

import { createHmac, timingSafeEqual } from "node:crypto";

export function verifySvixSignature(
  secret: string,
  id: string,
  timestamp: string,
  body: string,
  signatureHeader: string,
): boolean {
  try {
    if (!secret || !id || !timestamp || !signatureHeader) return false;
    const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
    const expected = createHmac("sha256", key)
      .update(`${id}.${timestamp}.${body}`)
      .digest();
    return signatureHeader
      .split(" ")
      .map((part) => part.split(",")[1])
      .filter((s): s is string => Boolean(s))
      .some((sig) => {
        try {
          const given = Buffer.from(sig, "base64");
          return given.length === expected.length && timingSafeEqual(given, expected);
        } catch {
          return false;
        }
      });
  } catch {
    return false;
  }
}
