# Careers and Rent Rewards staging status — 2026-09-22

## Accepted staging boundary

- GCP project: `accqui-rewards-staging`
- Region: `europe-west2`
- Artifact Registry repository: `accqui-rewards`
- Dedicated build identity:
  `accqui-rw-build-staging@accqui-rewards-staging.iam.gserviceaccount.com`
- No production project, service, user or DNS record was changed.

## Identity Platform

Multi-tenancy is enabled in the staging project. Two empty product tenants were
created:

| Product | Tenant ID | Authentication | End-user signup/deletion |
| --- | --- | --- | --- |
| Careers | `Accqui-Careers-Stg-h1c4e` | disabled | disabled |
| Rent Rewards | `Accqui-Rewards-Stg-xa37s` | disabled | disabled |

Password signup and email-link sign-in are also disabled. No users, providers,
sessions or refresh tokens were imported or copied. The existing
`Accqui-Staging-fwi9x` tenant in the production project was not reused or
changed.

## Temporary Supabase compatibility boundary

The product web application still contains Supabase-backed data access. Until
that code is replaced, staging uses different projects:

- Careers: `unvrecxpvujntqisbzlx` (`accqui-staging`)
- Rent Rewards: `jikothqjmoefpmqukeup` (`Accqui Product Staging`)

The build identity has per-secret access to four secrets for each product:
Supabase URL, Supabase publishable key, Identity Platform browser API key and
Server Actions encryption key. It has no project-wide Secret Manager access.
Secret payloads are not stored in the repository or this document.

Google login remains absent. Separate OAuth clients must be created and tested
before `_GOOGLE_CLIENT_ID` is populated for either product.

## Immutable images

### Careers

- Cloud Build: `c903c94b-b513-4a6b-826d-b7e8c4371574`
- Image tag:
  `europe-west2-docker.pkg.dev/accqui-rewards-staging/accqui-rewards/accqui-web-careers-staging:c903c94b-b513-4a6b-826d-b7e8c4371574`
- Digest:
  `sha256:fa693dbd8db1a0dd56b49db1f031874251ea60906fef5b00c1389023b0395eb7`

### Rent Rewards

- Cloud Build: `1c66b1c3-3c4a-4c59-b83d-b5f24e070492`
- Image tag:
  `europe-west2-docker.pkg.dev/accqui-rewards-staging/accqui-rewards/accqui-web-rewards-staging:1c66b1c3-3c4a-4c59-b83d-b5f24e070492`
- Digest:
  `sha256:e9ce91bf6174995ba1c37e126253783ba8b0a87d52348c57d7a4a1da1ee3bca6`

Both builds retained Supabase compatibility authority and kept financial
writes, partner invitations and partner provisioning off.

## Private Cloud Run staging deployment

The accepted digests are deployed as two private Cloud Run services in
`europe-west2`:

| Product | Service | Revision | Runtime identity |
| --- | --- | --- | --- |
| Careers | `accqui-web-careers-staging` | `accqui-web-careers-staging-00001-tzw` | `accqui-web-careers-stg@accqui-rewards-staging.iam.gserviceaccount.com` |
| Rent Rewards | `accqui-web-rewards-staging` | `accqui-web-rewards-staging-00001-vfb` | `accqui-web-rewards-stg@accqui-rewards-staging.iam.gserviceaccount.com` |

Both services require Cloud Run IAM authentication. An unauthenticated health
request returned `403`, neither service IAM policy contains `allUsers` or
`allAuthenticatedUsers`, and authenticated operator health checks returned
`200` with the expected immutable build IDs.

Each runtime identity has access only to its matching product's Supabase URL,
publishable key, Identity Platform browser API key, Server Actions key and
server-only Supabase secret key. Cross-product access checks returned zero and
neither runtime identity has a project-level IAM role. Secret payloads were
streamed directly from the authenticated provider CLI into Secret Manager and
were not printed or stored locally.

The route-boundary smoke test passed:

- Careers `/careers` returned `200`, `/app` redirected to `/careers`, and the
  Rewards overview API returned `404`.
- Rent Rewards `/app` redirected to its own sign-in page, `/portal` redirected
  to `/app`, and the Careers candidate API returned `404`.

Identity Platform server sessions, cross-product legacy grace, Cloud SQL/GCS
writes, AI/property/move-in processing, outbox processing, financial writes,
partner invitations, partner provisioning, rent evidence, visit check-in,
banking and voice storage are explicitly disabled on both services.

## Remaining staging acceptance gates

1. Rebuild with the accepted service origin or configure the accepted staging
   subdomains, then add only the matching Supabase callback allowlist.
2. Create one synthetic account per product and run cross-login, cookie, reset,
   administration and data-isolation acceptance.
3. Keep both Identity Platform tenants disabled until their separate OAuth and
   session acceptance passes.

Do not expose either service publicly, configure production DNS, enable Google
login, migrate real users or enable any financial/rent/banking authority before
these gates pass.
