# Careers and Rent Rewards isolation — v1

## Decision

Accqui runs three web surfaces. They are not role variants inside one logged-in
application.

| Surface | Canonical host | Authentication | Signed-in home | Administration |
| --- | --- | --- | --- | --- |
| Public company site | `accqui.com` | none by default | n/a | none |
| Careers | `careers.accqui.com` | Careers tenant/project only | `/portal` | `/admin` |
| Rent Rewards | `rewards.accqui.com` | Rewards tenant/project only | `/app` | `/admin/rewards` |

The two authenticated surfaces may deploy the same immutable application image,
but each deployment has a fixed `ACCQUI_PRODUCT_SURFACE` and a matching public
selector. The runtime rejects a mismatch. Each surface selects different auth,
database and service credentials and uses different host-only cookie names.

## Isolation guarantees

1. A Careers session cookie is not named like a Rewards cookie and uses the
   `__Host-` prefix in production. It cannot carry a `Domain` attribute and is
   therefore never shared between subdomains.
2. Careers and Rewards use separate Supabase projects while Supabase remains in
   service. Each project has its own `auth.users`, `profiles`, RLS policies,
   publishable key and service-role secret. No service-role key is accepted as a
   fallback by the other surface.
3. When Identity Platform becomes authoritative, Careers and Rewards use
   separate tenant IDs. They may also use separate GCP projects. The server and
   browser both bind to the selected tenant.
4. Careers cannot route to `/app`, `/partners`, `/admin/rewards` or Rewards APIs.
   Rewards cannot route to `/portal`, `/careers`, `/join`, Careers administration
   or Careers APIs. Cross-product APIs return 404 rather than redirecting.
5. The Careers admin navigation never renders Rewards. The Rewards admin
   navigation renders only Rewards administration.
6. Email equality never links accounts across the two products. A person may use
   the same email address in both tenants, but the accounts remain independent.
7. Password reset, OAuth callback, sign-out and account deletion operate only in
   the current product tenant and return to that product's canonical host.

## Required deployment configuration

Set both selectors to the same value in every authenticated deployment:

```text
ACCQUI_PRODUCT_SURFACE=careers|rewards
NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE=careers|rewards
```

### Careers deployment

```text
NEXT_PUBLIC_CAREERS_SITE_URL=https://careers.accqui.com
NEXT_PUBLIC_CAREERS_SUPABASE_URL=https://<careers-project>.supabase.co
NEXT_PUBLIC_CAREERS_SUPABASE_PUBLISHABLE_KEY=<careers publishable key>
CAREERS_SUPABASE_SERVICE_ROLE_KEY=<server-only secret>

ACCQUI_CAREERS_IDENTITY_PLATFORM_PROJECT_ID=<gcp project>
ACCQUI_CAREERS_IDENTITY_PLATFORM_TENANT_ID=<careers tenant>
ACCQUI_CAREERS_IDENTITY_PLATFORM_SESSION_ORIGIN=https://careers.accqui.com
NEXT_PUBLIC_ACCQUI_CAREERS_IDENTITY_PLATFORM_API_KEY=<browser key>
NEXT_PUBLIC_ACCQUI_CAREERS_GOOGLE_CLIENT_ID=<careers OAuth client>
```

### Rent Rewards deployment

```text
NEXT_PUBLIC_REWARDS_SITE_URL=https://rewards.accqui.com
NEXT_PUBLIC_REWARDS_SUPABASE_URL=https://<rewards-project>.supabase.co
NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY=<rewards publishable key>
NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME=__session
REWARDS_SUPABASE_SERVICE_ROLE_KEY=<server-only secret>

ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID=<gcp project>
ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID=<rewards tenant>
ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_ORIGIN=https://rewards.accqui.com
NEXT_PUBLIC_ACCQUI_REWARDS_IDENTITY_PLATFORM_API_KEY=<browser key>
NEXT_PUBLIC_ACCQUI_REWARDS_GOOGLE_CLIENT_ID=<rewards OAuth client>
```

Never configure both product service-role secrets on the same deployment. Never
reuse an OAuth client between the subdomains. OAuth redirect allowlists must be
limited to the matching product host and its isolated staging alias.

## Data ownership

The Careers project owns applicants, applications, interviews, hiring feedback,
staff profiles and Careers administration.

The Rewards project owns renter profiles, rent-evidence metadata, partner access,
offers and Rewards-facing preferences. The governed points ledger remains in its
existing isolated Rewards Cloud SQL database; this split does not move or merge
financial authority.

Property AI analysis, move-in records, mobile applications, banking and automated
rent detection are outside this change.

## Rollout order

1. Create isolated staging auth/database projects or Identity Platform tenants.
2. Apply only the relevant product schema and RLS policies to each project.
3. Deploy two staging sites with separate secrets and both product selectors.
4. Create one synthetic account in each tenant and prove cross-login refusal,
   password reset isolation, cookie isolation and admin isolation.
5. Verify Careers application and hiring flows end to end.
6. Verify renter, rent-evidence, points-read and partner-dashboard flows end to
   end, with financial writes still default-off.
7. Configure DNS and OAuth callbacks for the two production subdomains.
8. Freeze the old shared login, migrate each user only to the product they use,
   reconcile counts, then enable each product independently.

Do not copy sessions or refresh tokens. Do not infer a Rewards account from a
Careers email, or the reverse. Keep the old shared deployment reversible until
both product-specific acceptance matrices pass.

## GCP staging build boundary

The repository now contains separate image-only Cloud Build definitions:

- `infra/gcp/cloudbuild-careers-web-staging.yaml`
- `infra/gcp/cloudbuild-rewards-web-staging.yaml`

They intentionally produce different images because Next.js embeds browser-safe
`NEXT_PUBLIC_*` configuration at build time. Each build pins its product selector,
canonical staging origin and product-scoped public credentials. The definitions
do not deploy Cloud Run, create tenants, modify DNS or switch data authority.

Both builds fail unless all four authority selectors remain `supabase`. This is
the temporary compatibility position while application data access is still
Supabase-backed; it is not permission to share a Supabase project between the
two products. The four product-scoped Secret Manager entries referenced by each
build must be created before submission. A missing entry fails the build. Both
builds run as the dedicated `accqui-rw-build-staging` service account and that
identity receives access only on the exact build secrets.

Google sign-in remains absent from both staging builds until separate OAuth
clients exist. `_GOOGLE_CLIENT_ID` is empty by default; do not reuse one OAuth
client across the products.

The Rewards build additionally asserts that financial writes, partner
invitations and partner provisioning remain off. Those runtime switches must
also be absent or false on the eventual Cloud Run staging service.

Identity Platform tenant provisioning is separately fail-closed. Run
`npm run gcp:product-tenants:plan` for a read-only plan. The provisioner mutates
only `accqui-rewards-staging`, requires an explicit `--apply`, and creates the
`Accqui-Careers-Stg` and `Accqui-Rewards-Stg` tenants with authentication,
password signup, email-link signin, client signup and client deletion disabled.
It never reads or writes users and refuses to repair a pre-existing tenant with
a weaker posture.
