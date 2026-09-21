# Web Rent Rewards and Partner Workspace v1

## Launch scope

- Web only. iOS and Android remain on hold.
- Renters can upload a JPG, PNG or PDF as proof of a rent payment, see the automatic result and receive points only through the Rewards ledger.
- Accqui creates partner records, verified locations and partner access assignments manually.
- There is no public partner registration or self-onboarding route.
- Active partner owners and managers can edit their customer-facing profile, locations and offers.
- Partners cannot read rent evidence, member records, balances, ledger entries or funding controls.

## Authority boundaries

- The existing web session proves the signed-in person.
- Every partner request also requires one exact active `rewards_partner_access` assignment and one matching active Cloud SQL partner staff membership.
- The Rewards API and Cloud SQL remain the business-data authority. Browser code never receives database or GCP credentials.
- All partner mutations use governed commands, an idempotency key, server-side role checks and the operations audit trail.
- Rent evidence is stored privately in GCS, processed by the configured GCP document processor and awarded by the append-only Rewards ledger only after deterministic checks pass.

## Default-off activation

Do not enable these settings until the corresponding backend revision is deployed and acceptance-tested:

1. Rewards API: `SUPABASE_PARTNER_READS_ENABLED=true`.
2. Rewards API: add `partner-operations` and `rent` to `SUPABASE_ALLOWED_WRITE_CAPABILITIES`.
3. Rewards API: `FEATURE_MANUAL_RENT_EVIDENCE=true` with the existing GCS and document-processor configuration.
4. Web: `REWARDS_API_BASE_URL` must point to the accepted HTTPS Rewards API revision.
5. Web: `REWARDS_RENT_EVIDENCE_ENABLED=true` only after the rent evidence API passes staging acceptance.

Disabling either write capability immediately returns its flow to fail-closed mode without changing database authority.

