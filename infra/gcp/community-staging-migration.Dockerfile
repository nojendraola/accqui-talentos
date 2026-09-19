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
COPY --chown=accqui:accqui infra/gcp/sql/community ./scripts/gcp/sql/community

USER accqui
CMD ["node", "scripts/gcp/community-staging-migration.mjs"]
