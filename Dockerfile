FROM node:22-bookworm-slim AS dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder

WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
ARG DEPLOYMENT_VERSION
# Hosted staging ONLY. Unset (the default) keeps a production build's scanner
# on the PRODUCTION trust domain. See scannerTrustDomain().
ARG NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN=
# Hosted staging ONLY. Unset keeps sign-in's production default (/portal).
# See src/lib/auth/default-destination.ts.
ARG NEXT_PUBLIC_AUTH_DEFAULT_NEXT=
# Stripe PUBLISHABLE key (pk_...). Not a secret, but Next inlines it at build
# time, so an image built without it shows payment as unavailable. Empty keeps
# the pay page's "unavailable" state rather than a guessed key.
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=

ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL} \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} \
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=${NEXT_SERVER_ACTIONS_ENCRYPTION_KEY} \
    DEPLOYMENT_VERSION=${DEPLOYMENT_VERSION} \
    NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN=${NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN} \
    NEXT_PUBLIC_AUTH_DEFAULT_NEXT=${NEXT_PUBLIC_AUTH_DEFAULT_NEXT} \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=${NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY}

RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 8080

CMD ["node", "server.js"]
