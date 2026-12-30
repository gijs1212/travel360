FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg fonts-dejavu-core && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node backend ./backend
COPY --chown=node:node packages ./packages
COPY --chown=node:node data/texel-roads.osm.json ./data/texel-roads.osm.json
RUN install -d -o node -g node /app/work/exports

USER node
CMD ["node", "--experimental-strip-types", "backend/server.ts"]
