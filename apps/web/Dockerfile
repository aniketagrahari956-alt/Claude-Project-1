# syntax=docker/dockerfile:1
# Build context: repository root  (docker build -f apps/web/Dockerfile .)
#
# NEXT_PUBLIC_* values are inlined into the browser bundle at build time,
# so they are build arguments. Never put secrets in them.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/sim/package.json packages/sim/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @dt/web --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web

# Empty WS URL = same origin (/ws through the reverse proxy)
ARG NEXT_PUBLIC_WS_URL=""
ARG NEXT_PUBLIC_MAP_TILES="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
ARG NEXT_PUBLIC_MAP_ATTRIBUTION="© OpenStreetMap contributors"
# Server-side rewrite target for /api/* (used when the proxy routes /api to web)
ARG API_URL="http://api:4000"
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL \
    NEXT_PUBLIC_MAP_TILES=$NEXT_PUBLIC_MAP_TILES \
    NEXT_PUBLIC_MAP_ATTRIBUTION=$NEXT_PUBLIC_MAP_ATTRIBUTION \
    API_URL=$API_URL \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @dt/web

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
