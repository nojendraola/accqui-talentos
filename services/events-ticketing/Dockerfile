# The Events booking service — API and recovery worker from ONE image.
#
# Two entrypoints, not two images: they perform the same operations against the
# same schema, so a version skew between them is a class of bug worth making
# unrepresentable. The API is the default command; the worker is selected by
# overriding it, which is what the Cloud Run job does.
#
# The service keeps a SINGLE runtime dependency (`pg`), so this installs from
# the lockfile with `--omit=dev` and nothing else. No build step, no bundler:
# the source is what runs, which is also what the tests ran against.

FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /app

# Dependencies first, so a source-only change does not reinstall them.
COPY services/events-ticketing/package.json services/events-ticketing/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY services/events-ticketing/src ./src
COPY services/events-ticketing/db ./db

# Never root. The image holds no credential; everything arrives as environment.
USER node

EXPOSE 8080

CMD ["node", "src/index.js"]
