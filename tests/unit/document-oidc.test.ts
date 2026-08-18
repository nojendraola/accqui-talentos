import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";

import { verifyGoogleOidcToken, type Jwk } from "@/lib/property/document-oidc";

// Real RS256 verification against an injected JWKS. A generated keypair signs
// tokens; the verifier is given the matching public JWK. Every failure mode the
// scanner callback must refuse is exercised with a genuinely-signed (or tampered)
// token — no network, no `jose`.

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "test-kid-1";
const jwkExport = publicKey.export({ format: "jwk" }) as { kty: string; n: string; e: string };
const jwk: Jwk = { kid: KID, kty: "RSA", n: jwkExport.n, e: jwkExport.e };
const fetchJwks = async () => [jwk];

const AUDIENCE = "https://accqui.com/api/internal/document-scan-callback";
const PRINCIPAL = "scanner@project.iam.gserviceaccount.com";
// Both the audience AND the principal must be configured, or the callback is dark.
const env = {
  PROPERTY_DOCUMENTS_SCAN_CALLBACK_AUDIENCE: AUDIENCE,
  PROPERTY_DOCUMENTS_SCANNER_PRINCIPAL_EMAIL: PRINCIPAL,
};
const NOW = new Date("2026-08-18T00:00:00Z");
const now = () => NOW;
const nowSec = Math.floor(NOW.getTime() / 1000);

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function signJwt(payload: Record<string, unknown>, kid = KID): string {
  const header = b64url(Buffer.from(JSON.stringify({ alg: "RS256", kid })));
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${body}`);
  signer.end();
  const sig = b64url(signer.sign(privateKey));
  return `${header}.${body}.${sig}`;
}

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: "https://accounts.google.com",
    aud: AUDIENCE,
    sub: "scanner-sa",
    email: PRINCIPAL,
    email_verified: true,
    exp: nowSec + 300,
    iat: nowSec,
    ...overrides,
  };
}

describe("verifyGoogleOidcToken", () => {
  it("accepts a correctly-signed token with the right issuer, audience and expiry", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims()), { fetchJwks, now, env });
    expect(r.ok).toBe(true);
  });

  it("is DARK (UNCONFIGURED) when no audience is set — fails closed", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims()), { fetchJwks, now, env: {} });
    expect(r).toEqual({ ok: false, reason: "UNCONFIGURED" });
  });

  it("is DARK when the audience is set but the principal is NOT (both are required)", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims()), {
      fetchJwks,
      now,
      env: { PROPERTY_DOCUMENTS_SCAN_CALLBACK_AUDIENCE: AUDIENCE },
    });
    expect(r).toEqual({ ok: false, reason: "UNCONFIGURED" });
  });

  it("rejects a wrong audience", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims({ aud: "https://evil.example" })), { fetchJwks, now, env });
    expect(r).toEqual({ ok: false, reason: "WRONG_AUDIENCE" });
  });

  it("rejects a wrong issuer", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims({ iss: "https://evil.example" })), { fetchJwks, now, env });
    expect(r).toEqual({ ok: false, reason: "WRONG_ISSUER" });
  });

  it("rejects an expired token (beyond skew)", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims({ exp: nowSec - 3600 })), { fetchJwks, now, env });
    expect(r).toEqual({ ok: false, reason: "EXPIRED" });
  });

  it("rejects a malformed token", async () => {
    expect(await verifyGoogleOidcToken("not.a.jwt.at.all", { fetchJwks, now, env })).toEqual({ ok: false, reason: "MALFORMED" });
    expect(await verifyGoogleOidcToken(null, { fetchJwks, now, env })).toEqual({ ok: false, reason: "MALFORMED" });
  });

  it("rejects an unknown signing key", async () => {
    const r = await verifyGoogleOidcToken(signJwt(claims(), "some-other-kid"), { fetchJwks, now, env });
    expect(r).toEqual({ ok: false, reason: "UNKNOWN_KEY" });
  });

  it("rejects a tampered payload (signature no longer matches)", async () => {
    const token = signJwt(claims());
    const [h, , s] = token.split(".");
    const forged = b64url(Buffer.from(JSON.stringify(claims({ sub: "attacker" }))));
    const r = await verifyGoogleOidcToken(`${h}.${forged}.${s}`, { fetchJwks, now, env });
    expect(r).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
  });

  it("rejects a valid-audience token from a DIFFERENT principal (aud is caller-chosen)", async () => {
    const wrong = await verifyGoogleOidcToken(
      signJwt(claims({ email: "someone@else.com" })),
      { fetchJwks, now, env },
    );
    expect(wrong).toEqual({ ok: false, reason: "UNTRUSTED_PRINCIPAL" });
  });

  it("rejects a matching email that is not email_verified", async () => {
    const wrong = await verifyGoogleOidcToken(
      signJwt(claims({ email_verified: false })),
      { fetchJwks, now, env },
    );
    expect(wrong).toEqual({ ok: false, reason: "UNTRUSTED_PRINCIPAL" });
  });
});
