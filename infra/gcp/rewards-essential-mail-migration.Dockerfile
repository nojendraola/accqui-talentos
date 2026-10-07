# Dedicated one-shot Rewards mail migration image. Never run the migration
# during image construction. A reviewed Node 22 image DIGEST is mandatory;
# there is intentionally no mutable/default base image or runtime approval.
ARG NODE_IMAGE
FROM ${NODE_IMAGE} AS dependencies
ARG NODE_IMAGE
WORKDIR /app

RUN node -e "if (!/^node:22(?:[.][0-9]+[.][0-9]+)?-bookworm-slim@sha256:[0-9a-f]{64}$/.test(process.argv[1]) || process.versions.node.split('.')[0] !== '22') throw new Error('PINNED_NODE_IMAGE_REQUIRED');" "$NODE_IMAGE"

# Use the accepted dependency lock, without lifecycle scripts. Only the two
# IAM Cloud SQL driver dependencies (and their transitive dependencies) remain
# after offline pruning; no website, mail-provider SDK or application is copied.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && node --input-type=module -e "import fs from 'node:fs'; const source = JSON.parse(fs.readFileSync('package.json', 'utf8')); const dependencies = { '@google-cloud/cloud-sql-connector': '1.10.0', pg: '8.16.3' }; for (const [name, version] of Object.entries(dependencies)) { if (source.dependencies[name] !== version) throw new Error('DRIVER_VERSION_MISMATCH'); } fs.writeFileSync('package.json', JSON.stringify({ name: 'accqui-rewards-essential-mail-migration', version: '1.0.0', private: true, dependencies }));" \
  && npm prune --offline --omit=dev --ignore-scripts --no-audit --no-fund \
  && node -e "require.resolve('@google-cloud/cloud-sql-connector'); require.resolve('pg');"

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN groupadd --system --gid 1001 accqui \
  && useradd --system --uid 1001 --gid accqui accqui

COPY --from=dependencies --chown=accqui:accqui /app/node_modules ./node_modules
COPY --chown=accqui:accqui scripts/gcp/rewards-essential-mail-migration.mjs ./scripts/gcp/rewards-essential-mail-migration.mjs
COPY --chown=accqui:accqui infra/gcp/sql/messaging/008_rewards_essential_mail.sql ./infra/gcp/sql/messaging/008_rewards_essential_mail.sql
COPY --chown=accqui:accqui infra/gcp/sql/messaging/009_rewards_essential_mail_acceptance.sql ./infra/gcp/sql/messaging/009_rewards_essential_mail_acceptance.sql

# Check raw artifact bytes only. Do NOT import or execute the runner here.
# Keep repository-relative SQL paths: the runner resolves ../../infra/gcp/sql/messaging/.
RUN node --input-type=module -e "import { readFileSync } from 'node:fs'; import { createHash } from 'node:crypto'; const artifacts = [ ['scripts/gcp/rewards-essential-mail-migration.mjs', '369a14fcf190e476225f556dd4bf6598b72b1b63d49a7dbf1cc672e2bfb42840'], ['infra/gcp/sql/messaging/008_rewards_essential_mail.sql', 'dc1219dbcdf6aa02287ae6286daf138eb04fb77e84c2a61df0e92cad55e8dab3'], ['infra/gcp/sql/messaging/009_rewards_essential_mail_acceptance.sql', 'a4a678a63d3a007304ca5ca28d5156aee350c4edf0576cc52c402415060b7bfb'] ]; for (const [path, expected] of artifacts) { if (createHash('sha256').update(readFileSync(path)).digest('hex') !== expected) throw new Error('ARTIFACT_CHECKSUM_MISMATCH'); }"

USER accqui
CMD ["node", "scripts/gcp/rewards-essential-mail-migration.mjs"]
