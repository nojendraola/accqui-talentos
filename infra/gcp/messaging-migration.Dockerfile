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
COPY --chown=accqui:accqui scripts/gcp/messaging-staging-migration.mjs ./scripts/gcp/messaging-staging-migration.mjs
COPY --chown=accqui:accqui scripts/gcp/messaging-staging-data.mjs ./scripts/gcp/messaging-staging-data.mjs
COPY --chown=accqui:accqui scripts/gcp/messaging-staging-runtime-acceptance.mjs ./scripts/gcp/messaging-staging-runtime-acceptance.mjs
COPY --chown=accqui:accqui infra/gcp/sql/messaging ./scripts/gcp/sql/messaging
COPY --chown=accqui:accqui infra/gcp/sql/production ./scripts/gcp/sql/production

USER accqui
CMD ["node", "scripts/gcp/messaging-staging-migration.mjs"]
