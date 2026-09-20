FROM node:22-bookworm-slim AS dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production

RUN groupadd --system --gid 1001 accqui \
  && useradd --system --uid 1001 --gid accqui accqui

COPY --from=dependencies --chown=accqui:accqui /app/node_modules ./node_modules
COPY --chown=accqui:accqui scripts/gcp/community-staging-migration.mjs ./scripts/gcp/community-staging-migration.mjs
COPY --chown=accqui:accqui infra/gcp/sql/community ./infra/gcp/sql/community
COPY --chown=accqui:accqui infra/gcp/sql/admin-shell ./infra/gcp/sql/admin-shell
COPY --chown=accqui:accqui infra/gcp/sql/001_platform_waitlist_runtime.sql ./infra/gcp/sql/platform/001_platform_waitlist_runtime.sql
COPY --chown=accqui:accqui infra/gcp/sql/002_platform_waitlist_acceptance.sql ./infra/gcp/sql/platform/002_platform_waitlist_acceptance.sql
COPY --chown=accqui:accqui infra/gcp/sql/007_platform_authorisation_context.sql ./infra/gcp/sql/platform/007_platform_authorisation_context.sql
COPY --chown=accqui:accqui infra/gcp/sql/staging/001_migration_default_privileges.sql ./infra/gcp/sql/staging/001_migration_default_privileges.sql

USER accqui
CMD ["node", "scripts/gcp/community-staging-migration.mjs"]
