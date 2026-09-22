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

## Remaining before staging deployment

1. Create one least-privilege runtime service account per product.
2. Store one server-only Supabase secret key per product and grant it only to
   the matching runtime identity.
3. Deploy each digest as a private Cloud Run service first.
4. Run signed-out route-boundary and health checks through authenticated
   operator access.
5. Rebuild with the accepted service origin or configure the accepted staging
   subdomains, then add only the matching Supabase callback allowlist.
6. Create one synthetic account per product and run cross-login, cookie, reset,
   administration and data-isolation acceptance.
7. Keep both Identity Platform tenants disabled until their separate OAuth and
   session acceptance passes.

Do not expose either service publicly, configure production DNS, enable Google
login, migrate real users or enable any financial/rent/banking authority before
these gates pass.
