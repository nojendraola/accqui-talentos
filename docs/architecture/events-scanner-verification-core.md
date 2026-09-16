# Events scanner: offline credential verification core

Status: implemented 16 September 2026 on `claude/events-scanner-verification`. A **library**
only. There is no scanner screen, no device storage, no admission record and no pack. It is
the part of the scanner that does not depend on the unapproved offline operating policies.

## What it does

`src/lib/events/scanner/verify-credential.ts` uses Web Crypto (`crypto.subtle`) with no Node APIs,
so it runs in a browser, an installed PWA or Node 20+.

- **`loadTrustedKeys(document, trustDomain)`** imports public keys (for example the body of
  `GET /v1/ticket-verification-keys`). It refuses any key that:
  - is not ES256 / P-256;
  - carries a private member (`d`);
  - belongs to another trust domain;
  - has a key id not derived from the key itself (`dev-`/`prd-` + the first 16 hex characters of
    SHA-256 over the SPKI DER, the service signer's derivation).

  Refused keys are excluded and reported, never partially trusted.
- **`verifyTicketCredential(text, { trustDomain, keys, expectedEventId })`** checks, in the same
  order as the service: strict parse → trust domain → key known in that domain → ES256 signature
  (IEEE P1363) → event. It never throws for a bad credential.
- **`scannerTrustDomain({ nodeEnv, acceptDevelopmentKeys })`**: a production build is always
  `PRODUCTION`. Development credentials are accepted only in a non-production build that
  explicitly asks.

## Evidence

- Shared vectors, `services/events-ticketing/test/fixtures/credential-vectors.json`, are
  **signed by the service's own signer** (`scripts/generate-credential-vectors.js`) with keys
  generated for the file and discarded; only public halves are stored. They contain 12 credential
  cases (valid, wrong event, tampered signature and ticket id, impostor key under a trusted id,
  unknown key, both cross-domain directions, four malformed) and 5 key-set cases.
- Browser core: 21/21 (`tests/unit/events-scanner-verify.test.ts`). Service Node verifier against
  the same file: 12/12 (`test/credential-vectors.test.js`). Removing the trust-domain check or the
  key-id derivation check fails 3 of them.
- Real data, 16 Sep 2026: the three tickets issued for the Stripe test order `f14707d1` verified
  with keys fetched from the live service, and were rejected by a production-configured scanner.

## Explicitly not here, and why

| Missing | Depends on |
| --- | --- |
| Admission decision and "already used" | Durable admission records and conflict rules |
| Offline pack (which tickets a device may admit) | **O1**: sales freeze and pack preparation, not approved |
| Refund / cancellation after a pack exists | **O2**: revocation after preparation, not approved; refunds are not implemented |
| Device handover and a single active authority | **O3**: not approved |
| IndexedDB durability, service worker, multi-tab, restart | Device matrix on real phones |
| Camera QR decoding | Physical-device testing (Chromium `BarcodeDetector` was used only in desktop e2e) |
| Production keys | Secret Manager or KMS, and a production trust domain in the key registry (migration) |

The recommended O1/O2/O3 policies, awaiting approval, are in `events-scanner-operating-policies.md`.

A valid signature is **not** admission. Nothing here should be presented to staff as "valid
ticket" until those decisions exist.
