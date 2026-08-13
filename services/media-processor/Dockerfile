# Accqui media processor.
#
# Pinned by DIGEST, not by tag: a tag is a moving pointer, and an untracked base
# upgrade would silently change FFmpeg and therefore change derivative bytes.
# Reproducibility is the whole point of recording a contract version.
FROM node:22-bookworm-slim@sha256:d649c27dae7ba0137b3cef5dd75baa422c08dc3d9e3fc0c23dfb172dc3cc6436

# ffmpeg + ffprobe are the reason this service exists — the Netlify runtime has
# no video decoder at all.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY src ./src

# Non-root. The worker handles renter video; it has no reason to be root.
RUN useradd --system --uid 10001 --create-home worker \
 && chown -R worker:worker /app
USER worker

ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "src/index.js"]
