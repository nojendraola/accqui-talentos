# accqui-property-ai — private Cloud Run AI worker.
#
# Base image pinned by DIGEST, resolved from a real `docker pull` (node:22-alpine,
# v22.23.2) — never a tag, which is mutable, and never a digest invented to look
# plausible.
#
# The build context is the REPO ROOT, because the worker bundles the app's real
# AI contract (prompt, taxonomy, response schema, safety rules). One definition,
# not a second copy that can quietly stop matching.
FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS build
WORKDIR /build

# App sources the bundle reaches into, plus the worker itself.
COPY package.json package-lock.json ./
COPY src ./src
COPY services/property-ai-worker/package*.json ./services/property-ai-worker/
COPY services/property-ai-worker/build.mjs ./services/property-ai-worker/build.mjs
COPY services/property-ai-worker/src ./services/property-ai-worker/src

RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npm ci --prefix services/property-ai-worker --ignore-scripts --no-audit --no-fund \
 && node services/property-ai-worker/build.mjs

# ── runtime ──
FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32
WORKDIR /app
ENV NODE_ENV=production

# Only the SDK. No Supabase client: this worker has no database authority and
# installing one would be an invitation to give it some.
COPY services/property-ai-worker/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force

COPY --from=build /build/services/property-ai-worker/dist ./dist

# Non-root. `node` (uid 1000) ships with the base image.
USER node

EXPOSE 8080
CMD ["node", "dist/index.js"]
